import { SettledDay } from "#contracts/branch-settling/branch-settling.contract.ts";
import type {
  LocalBranch,
  RepositoryRefs,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  localBranchFormat,
  localBranchFromFields,
  parseForEachRef,
  remoteBranchFromFields,
  remoteDefaultBranchFromFields,
  remoteRefFormat,
  tagFormat,
  tagFromFields,
} from "#server/features/repository-refs/git/parse-for-each-ref.ts";
import {
  canonicalizePath,
  readWorktrees,
} from "#server/repository/repository-access.ts";

const readTimeoutMilliseconds = 15_000;
const maximumRefsOutputBytes = 16 * 1_048_576;

export async function readRepositoryRefs(
  git: GitCommandRunner,
  repository: {
    readonly id: string;
    readonly logicalRepositoryId?: string;
    readonly path: string;
  },
): Promise<RepositoryRefs> {
  const [branches, remoteRefs, tags, worktrees, config] = await Promise.all([
    listRefs(git, repository.path, {
      format: localBranchFormat,
      limit: 10_000,
      pattern: "refs/heads",
      sort: ["-committerdate"],
    }),
    listRefs(git, repository.path, {
      format: remoteRefFormat,
      limit: 20_000,
      pattern: "refs/remotes",
      sort: ["refname", "-symref"],
    }),
    listRefs(git, repository.path, {
      format: tagFormat,
      limit: 10_000,
      pattern: "refs/tags",
      sort: ["-creatordate"],
    }),
    readWorktrees(git, repository.path),
    readRefsConfig(git, repository.path),
  ]);
  return {
    remoteProviders: remoteProvidersFromConfig(config),
    branches: withSettlements(
      await canonicalizeBranchWorktrees(
        branches.fields.flatMap(withDefined(localBranchFromFields)),
      ),
      branchSettlements(config),
    ),
    logicalRepositoryId: repository.logicalRepositoryId ?? repository.id,
    remoteBranches: remoteRefs.fields.flatMap(
      withDefined(remoteBranchFromFields),
    ),
    remoteDefaultBranches: remoteRefs.fields.flatMap(
      withDefined(remoteDefaultBranchFromFields),
    ),
    repositoryId: repository.id,
    tags: tags.fields.flatMap(withDefined(tagFromFields)),
    truncated: {
      branches: branches.truncated,
      remoteBranches: remoteRefs.truncated,
      tags: tags.truncated,
    },
    worktrees,
  };
}

async function listRefs(
  git: GitCommandRunner,
  directory: string,
  namespace: {
    readonly format: string;
    readonly limit: number;
    readonly pattern: string;
    readonly sort: readonly string[];
  },
) {
  const fields = parseForEachRef(
    await runRepositoryGit(
      git,
      directory,
      [
        "for-each-ref",
        `--format=${namespace.format}`,
        ...namespace.sort.map((key) => `--sort=${key}`),
        `--count=${namespace.limit + 1}`,
        namespace.pattern,
      ],
      {
        maxOutputBytes: maximumRefsOutputBytes,
        timeoutMilliseconds: readTimeoutMilliseconds,
      },
    ),
  );
  return {
    fields: fields.slice(0, namespace.limit),
    truncated: fields.length > namespace.limit,
  };
}

function canonicalizeBranchWorktrees(branches: readonly LocalBranch[]) {
  return Promise.all(
    branches.map(async (branch) =>
      branch.worktreePath === undefined
        ? branch
        : {
            ...branch,
            worktreePath: await canonicalizePath(branch.worktreePath),
          },
    ),
  );
}

function withDefined<Input, Output>(
  convert: (input: Input) => Output | undefined,
) {
  return (input: Input) => {
    const output = convert(input);
    return output === undefined ? [] : [output];
  };
}

function readRefsConfig(git: GitCommandRunner, directory: string) {
  return runRepositoryGit(
    git,
    directory,
    [
      "config",
      "--get-regexp",
      "^(remote\\..*\\.url|branch\\..*\\.rebasesettled)$",
    ],
    { timeoutMilliseconds: 5_000, maxOutputBytes: 4 * 1_048_576 },
  ).catch(() => "");
}

export function branchSettlements(output: string) {
  return new Map(
    output.split("\n").flatMap((line) => {
      const match = /^branch\.(.+)\.rebasesettled(?: (.*))?$/.exec(line.trim());
      return match?.[1] === undefined
        ? []
        : [[match[1], match[2] ?? ""] as const];
    }),
  );
}

const isSettledDay = (value: unknown) => SettledDay.safeParse(value).success;

function withSettlements(
  branches: readonly LocalBranch[],
  settlements: ReadonlyMap<string, string>,
) {
  return settlements.size === 0
    ? branches
    : branches.map((branch) => {
        const settled = settlements.get(branch.name);
        return isSettledDay(settled) ? { ...branch, settled } : branch;
      });
}

export function primaryRemote(urls: ReadonlyMap<string, string>) {
  return urls.has("origin")
    ? "origin"
    : urls.size === 1
      ? [...urls.keys()][0]
      : undefined;
}

export function remoteUrls(output: string) {
  return new Map(
    output.split("\n").flatMap((line) => {
      const match = /^remote\.(.+)\.url\s+(.+)$/.exec(line.trim());
      return match?.[1] === undefined || match[2] === undefined
        ? []
        : [[match[1], match[2]] as const];
    }),
  );
}

export function remoteLocation(address: string) {
  if (address.includes("://")) {
    try {
      const url = new URL(address);
      return { host: url.hostname.toLowerCase(), path: url.pathname };
    } catch {
      return undefined;
    }
  }
  const match = /^(?:[^@/]+@)?([^/:]+):(.+)$/.exec(address);
  return match?.[1] === undefined || match[2] === undefined
    ? undefined
    : { host: match[1].toLowerCase(), path: match[2] };
}

export function remotePath(address: string) {
  const location = remoteLocation(address);
  return (
    location && {
      host: location.host,
      parts: location.path
        .replace(/^\/+|\/+$/g, "")
        .replace(/\.git$/, "")
        .split("/"),
    }
  );
}

type Provider = NonNullable<
  RepositoryRefs["remoteProviders"]
>[number]["provider"];

export function remoteProvidersFromConfig(
  output: string,
): NonNullable<RepositoryRefs["remoteProviders"]> {
  const remotes = new Map<string, Provider>();
  for (const line of output.split("\n")) {
    const match = /^remote\.(.+)\.url\s+(.+)$/.exec(line.trim());
    const remote = match?.[1];
    const address = match?.[2];
    if (
      remote === undefined ||
      remote.length > 255 ||
      address === undefined ||
      remotes.has(remote)
    )
      continue;
    remotes.set(remote, providerForAddress(address));
    if (remotes.size === 256) break;
  }
  return [...remotes].map(([remote, provider]) => ({ remote, provider }));
}

function providerForAddress(address: string): Provider {
  let host: string;
  try {
    host = address.includes("://")
      ? new URL(address).hostname.toLowerCase()
      : (/^(?:[^@/]+@)?([^/:]+):/.exec(address)?.[1]?.toLowerCase() ?? "");
  } catch {
    return "git";
  }
  if (host === "github.com" || host === "ssh.github.com") return "github";
  if (host === "gitlab.com" || host === "altssh.gitlab.com") return "gitlab";
  if (
    host === "bitbucket.org" ||
    host === "ssh.bitbucket.org" ||
    host === "altssh.bitbucket.org"
  )
    return "bitbucket";
  if (
    host === "dev.azure.com" ||
    host === "ssh.dev.azure.com" ||
    host.endsWith(".visualstudio.com")
  )
    return "azure";
  if (host === "codeberg.org") return "codeberg";
  if (/^git-codecommit\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/.test(host))
    return "aws";
  const label = host.split(".")[0];
  if (
    label === "gitlab" ||
    label === "gitea" ||
    label === "forgejo" ||
    label === "bitbucket"
  )
    return label;
  return "git";
}

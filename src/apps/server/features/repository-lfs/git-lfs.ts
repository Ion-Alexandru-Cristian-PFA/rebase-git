import { homedir } from "node:os";
import type { ChangedLines } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { GitStatus } from "#contracts/source-control/source-control.contract.ts";
import {
  fullListing,
  type GitCommand,
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
  runRepositoryGitOutput,
} from "#server/adapters/local-git/git-commands.ts";

export type GitLfs = ReturnType<typeof createGitLfs>;

const filtersOff = [
  "-c",
  "filter.lfs.process=",
  "-c",
  "filter.lfs.clean=",
  "-c",
  "filter.lfs.smudge=",
  "-c",
  "filter.lfs.required=false",
];
const progressOnStdout = {
  environment: { GIT_LFS_FORCE_PROGRESS: "1" },
  progressStream: "stdout",
  timeoutMilliseconds: 6 * 60 * 60_000,
} as const;

export function createGitLfs(git: GitCommandRunner) {
  let known: Promise<GitStatus> | undefined;
  let probing: Promise<GitStatus> | undefined;
  const rescan = () => {
    probing ??= probeGitLfs(git).finally(() => {
      probing = undefined;
    });
    known = probing;
    return probing;
  };
  const status = () => known ?? rescan();
  const command = async <Command extends Pick<GitCommand, "globalArguments">>(
    next: Command,
  ) =>
    (await status())._tag === "Available"
      ? next
      : {
          ...next,
          globalArguments: [...filtersOff, ...(next.globalArguments ?? [])],
        };
  return {
    status,
    rescan,
    installed: async () => (await status())._tag === "Available",
    git: {
      run: async (next) => git.run(await command(next)),
      stream: async function* (next) {
        yield* git.stream(await command(next));
      },
    } satisfies GitCommandRunner,
  };
}

async function probeGitLfs(git: GitCommandRunner): Promise<GitStatus> {
  try {
    const { exitCode, stdout } = await git.run({
      directory: homedir(),
      arguments: ["lfs", "version"],
      signal: new AbortController().signal,
    });
    const version = stdout.trim().split(" ")[0];
    return exitCode === 0 && version?.startsWith("git-lfs/")
      ? { _tag: "Available", version }
      : { _tag: "Missing" };
  } catch {
    return { _tag: "Missing" };
  }
}

export function runGitLfs(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  options: GitCommandOptions = {},
) {
  return runRepositoryGit(git, directory, ["lfs", ...args], {
    ...options,
    literalPathspecs: false,
  });
}

export async function largeFilePaths(
  git: GitCommandRunner,
  directory: string,
  paths: readonly string[],
) {
  const found = new Set<string>();
  if (paths.length === 0) return found;
  const output = await runRepositoryGit(
    git,
    directory,
    ["check-attr", "-z", "--stdin", "filter"],
    { ...fullListing, input: paths.map((path) => `${path}\0`).join("") },
  );
  const fields = output.split("\0");
  for (let index = 0; index + 2 < fields.length; index += 3)
    if (fields[index + 2] === "lfs") found.add(fields[index] ?? "");
  return found;
}

export function markLargeFile<
  File extends { readonly path: string; readonly lines: ChangedLines },
>(file: File, large: ReadonlySet<string>) {
  return large.has(file.path)
    ? { ...file, lines: null, lfs: true }
    : { ...file, lfs: false };
}

export async function downloadLargeFiles(
  git: GitCommandRunner,
  directory: string,
  paths?: readonly string[],
  commits: readonly string[] = [],
) {
  if (paths !== undefined && commits.length > 0) {
    const source = await sourceRemote(git, directory);
    if (source === undefined) return;
    await runGitLfs(
      git,
      directory,
      ["fetch", `--include=${includePattern(paths)}`, source, ...commits],
      progressOnStdout,
    );
    return;
  }
  const tracked = await runRepositoryGit(
    git,
    directory,
    ["ls-files", "-z", "--", ":(attr:filter=lfs)"],
    { literalPathspecs: false },
  );
  if (tracked === "") return;
  await runGitLfs(
    git,
    directory,
    [
      "pull",
      ...(paths === undefined ? [] : [`--include=${includePattern(paths)}`]),
    ],
    progressOnStdout,
  );
}

export async function fetchLargeFiles(
  lfs: GitLfs,
  git: GitCommandRunner,
  directory: string,
  target: string,
  remote?: string,
) {
  if (!(await lfs.installed())) return;
  if (!(await usesLargeFiles(git, directory, target))) return;
  const source = remote ?? (await sourceRemote(git, directory, target));
  if (source === undefined) return;
  await runGitLfs(git, directory, ["fetch", source, target], {
    ...progressOnStdout,
  });
}

async function usesLargeFiles(
  git: GitCommandRunner,
  directory: string,
  target: string,
) {
  const { exitCode } = await runRepositoryGitOutput(
    git,
    directory,
    [
      "grep",
      "--quiet",
      "--fixed-strings",
      "filter=lfs",
      target,
      "--",
      ":(glob)**/.gitattributes",
    ],
    { exitCodes: [0, 1, 128], literalPathspecs: false },
  );
  return exitCode === 0;
}

async function sourceRemote(
  git: GitCommandRunner,
  directory: string,
  branchRef?: string,
) {
  const [remotes, upstream] = await Promise.all([
    runRepositoryGit(git, directory, ["remote"]).then((output) =>
      output.split("\n").filter(Boolean),
    ),
    branchRef === undefined
      ? ""
      : runRepositoryGit(git, directory, [
          "for-each-ref",
          "--format=%(upstream:remotename)",
          branchRef,
        ]).then((output) => output.trim()),
  ]);
  if (remotes.includes(upstream)) return upstream;
  return remotes.includes("origin") ? "origin" : remotes[0];
}

function includePattern(paths: readonly string[]) {
  return paths.map((path) => path.replace(/[\\*?[\],]/g, "\\$&")).join(",");
}

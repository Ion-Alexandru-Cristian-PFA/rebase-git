import { open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  BranchDetailsApi,
  BranchGroupName,
  maximumBranches,
  type RepositoryBranchDetails,
} from "#contracts/branch-details/branch-details.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
  uninterruptible,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  readGitCommonDirectory,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  settlePolicy,
  unlockedSettlePolicy,
  writeBranchSetting,
} from "#server/features/branch-settling/branch-settling.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import { parseForEachRef } from "#server/features/repository-refs/git/parse-for-each-ref.ts";

const branchPrefix = "refs/heads/";
const largeOutput = { maxOutputBytes: 16 * 1_048_576 };

export function branchDetailsFeature(
  dependencies: RepositoryDependencies & {
    readonly events: EnvironmentEventPublisher;
  },
) {
  const { command, repository } = repositoryRoutes(dependencies);
  const { coordination, events, git } = dependencies;
  return {
    routes: [
      repository(BranchDetailsApi.read, (_, { path }) =>
        readBranchDetails(git, path),
      ),
      command(
        BranchDetailsApi.group,
        unlockedSettlePolicy,
        async ({ group, names, repositoryId, worktreePath }, runner) => {
          await uninterruptible(async () => {
            const before = await readGroups(runner, worktreePath);
            await writeBranchSetting(
              runner,
              coordination,
              worktreePath,
              names,
              "rebaseGroup",
              group ?? undefined,
            );
            if (group !== null && !before.order.includes(group))
              await coordination.run(worktreePath, settlePolicy, () =>
                writeGroupOrder(
                  runner,
                  worktreePath,
                  placeNewGroup(before, group, names),
                ),
              );
          });
          events.publishChanged([repositoryId], "Refs");
          return {};
        },
      ),
      command(
        BranchDetailsApi.order,
        settlePolicy,
        async ({ groups, repositoryId, worktreePath }, runner) => {
          await writeGroupOrder(runner, worktreePath, groups);
          events.publishChanged([repositoryId], "Refs");
          return {};
        },
      ),
    ],
  } satisfies EnvironmentFeature;
}

async function readBranchDetails(
  git: GitCommandRunner,
  directory: string,
): Promise<RepositoryBranchDetails> {
  const [{ branches, trunk }, { groupOf, order }, common] = await Promise.all([
    listBranches(git, directory),
    readGroups(git, directory),
    readGitCommonDirectory(git, directory),
  ]);
  return {
    ...(trunk === undefined ? {} : { trunk }),
    groups: order,
    branches: await mapConcurrently(branches, async ({ name, committedAt }) => {
      const group = groupOf.get(name);
      return {
        name,
        createdAt: (await readCreatedAt(common, name)) ?? committedAt,
        ...(group === undefined ? {} : { group }),
      };
    }),
  };
}

async function readCreatedAt(commonDirectory: string, name: string) {
  const log = await open(
    join(commonDirectory, "logs", branchPrefix, name),
  ).catch(() => undefined);
  if (log === undefined) return undefined;
  try {
    const { buffer, bytesRead } = await log.read(Buffer.alloc(1_024));
    const [entry = ""] = buffer.toString("utf8", 0, bytesRead).split("\t", 1);
    const seconds = /> (\d+) [+-]\d{4}$/.exec(entry)?.[1];
    return seconds === undefined ? undefined : Number(seconds);
  } catch {
    return undefined;
  } finally {
    await log.close();
  }
}

async function listBranches(git: GitCommandRunner, directory: string) {
  const refs = parseForEachRef(
    await runRepositoryGit(
      git,
      directory,
      [
        "for-each-ref",
        "--format=%(refname)%00%(committerdate:unix)%00%(symref)",
        "--sort=-committerdate",
        branchPrefix,
        "refs/remotes/**/HEAD",
      ],
      largeOutput,
    ),
  );
  const branches = refs
    .flatMap(([ref = "", committedAt = ""]) =>
      ref.startsWith(branchPrefix)
        ? [
            {
              name: ref.slice(branchPrefix.length),
              committedAt: Number(committedAt),
            },
          ]
        : [],
    )
    .slice(0, maximumBranches);
  const defaults = refs.flatMap(([ref = "", , target = ""]) => {
    const remote = ref.slice(0, -"HEAD".length);
    return ref.startsWith("refs/remotes/") && target.startsWith(remote)
      ? [{ remote, name: target.slice(remote.length) }]
      : [];
  });
  const trunk = (
    defaults.find(({ remote }) => remote === "refs/remotes/origin/") ??
    defaults[0] ??
    branches.find(({ name }) => name === "main") ??
    branches.find(({ name }) => name === "master")
  )?.name;
  return { branches, trunk };
}

async function readGroups(git: GitCommandRunner, directory: string) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "config",
      "--local",
      "--get-regexp",
      "^(rebase\\.grouporder|branch\\..*\\.rebasegroup)$",
    ],
    { ...largeOutput, exitCodes: [0, 1] },
  );
  const groupOf = new Map<string, string>();
  let saved: readonly string[] = [];
  for (const line of output.split("\n")) {
    const [, name, value] =
      /^(?:rebase\.grouporder|branch\.(.+)\.rebasegroup) (.+)$/.exec(line) ??
      [];
    if (value === undefined) continue;
    if (name === undefined) saved = parseGroupOrder(value);
    else if (BranchGroupName.safeParse(value).success) groupOf.set(name, value);
  }
  const existing = new Set(groupOf.values());
  const placed = new Set(saved.filter((group) => existing.has(group)));
  return {
    groupOf,
    order: [
      ...[...existing].filter((group) => !placed.has(group)).sort(),
      ...placed,
    ],
  };
}

function parseGroupOrder(value: string): readonly string[] {
  try {
    return z.array(BranchGroupName).parse(JSON.parse(value));
  } catch {
    return [];
  }
}

function writeGroupOrder(
  git: GitCommandRunner,
  directory: string,
  groups: readonly string[],
) {
  return runRepositoryGit(git, directory, [
    "config",
    "--local",
    "rebase.groupOrder",
    JSON.stringify(groups),
  ]);
}

function placeNewGroup(
  { groupOf, order }: Awaited<ReturnType<typeof readGroups>>,
  group: string,
  names: readonly string[],
) {
  const moved = new Set(names);
  const [from, ...others] = new Set(names.map((name) => groupOf.get(name)));
  const renamed =
    from !== undefined &&
    others.length === 0 &&
    [...groupOf].every(([name, old]) => old !== from || moved.has(name));
  return renamed
    ? order.map((old) => (old === from ? group : old))
    : [group, ...order];
}

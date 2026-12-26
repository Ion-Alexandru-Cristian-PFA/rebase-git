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
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  unlockedSettlePolicy,
  writeBranchSetting,
} from "#server/features/branch-settling/branch-settling.ts";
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
          await uninterruptible(() =>
            writeBranchSetting(
              runner,
              coordination,
              worktreePath,
              names,
              "rebaseGroup",
              group ?? undefined,
            ),
          );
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
  const [{ branches, trunk }, groups] = await Promise.all([
    listBranches(git, directory),
    readGroups(git, directory),
  ]);
  const counts =
    trunk === undefined
      ? undefined
      : await countCommits(git, directory, trunk.tip);
  return {
    ...(trunk === undefined ? {} : { trunk: trunk.name }),
    branches: branches.map(({ name, committedAt }) => {
      const group = BranchGroupName.safeParse(groups.get(name)).data;
      return {
        name,
        committedAt,
        ...(group === undefined ? {} : { group }),
        ...counts?.get(name),
      };
    }),
  };
}

async function listBranches(git: GitCommandRunner, directory: string) {
  const refs = parseForEachRef(
    await runRepositoryGit(
      git,
      directory,
      [
        "for-each-ref",
        "--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(symref)",
        "--sort=-committerdate",
        branchPrefix,
        "refs/remotes/**/HEAD",
      ],
      largeOutput,
    ),
  );
  const branches = refs
    .flatMap(([ref = "", tip = "", committedAt = ""]) =>
      ref.startsWith(branchPrefix)
        ? [
            {
              name: ref.slice(branchPrefix.length),
              tip,
              committedAt: Number(committedAt),
            },
          ]
        : [],
    )
    .slice(0, maximumBranches);
  const defaults = refs.flatMap(([ref = "", tip = "", , target = ""]) => {
    const remote = ref.slice(0, -"HEAD".length);
    return ref.startsWith("refs/remotes/") && target.startsWith(remote)
      ? [{ remote, name: target.slice(remote.length), tip }]
      : [];
  });
  const trunk =
    defaults.find(({ remote }) => remote === "refs/remotes/origin/") ??
    defaults[0] ??
    branches.find(({ name }) => name === "main") ??
    branches.find(({ name }) => name === "master");
  return { branches, trunk };
}

async function readGroups(git: GitCommandRunner, directory: string) {
  const output = await runRepositoryGit(
    git,
    directory,
    ["config", "--local", "--get-regexp", "^branch\\..*\\.rebasegroup$"],
    { ...largeOutput, exitCodes: [0, 1] },
  );
  return new Map(
    output.split("\n").flatMap((line) => {
      const [, name, group] =
        /^branch\.(.+)\.rebasegroup (.+)$/.exec(line) ?? [];
      return name === undefined || group === undefined
        ? []
        : [[name, group] as const];
    }),
  );
}

async function countCommits(
  git: GitCommandRunner,
  directory: string,
  base: string,
) {
  try {
    const refs = parseForEachRef(
      await runRepositoryGit(
        git,
        directory,
        [
          "for-each-ref",
          `--format=%(refname)%00%(ahead-behind:${base})`,
          branchPrefix,
        ],
        largeOutput,
      ),
    );
    return new Map(
      refs.map(([ref = "", counts = ""]) => {
        const [ahead = 0, behind = 0] = counts.split(" ").map(Number);
        return [ref.slice(branchPrefix.length), { ahead, behind }];
      }),
    );
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    return undefined;
  }
}

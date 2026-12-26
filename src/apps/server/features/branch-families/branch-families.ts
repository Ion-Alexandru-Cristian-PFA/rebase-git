import {
  type ArrangeBranches,
  type BranchFamilies,
  BranchFamiliesApi,
  BranchGroupName,
  maximumBranches,
} from "#contracts/branch-families/branch-families.contract.ts";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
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
  writeBranchConfig,
} from "#server/features/branch-settling/branch-settling.ts";
import {
  branchRef,
  readBranchTarget,
} from "#server/features/repository-refs/git/branches/branch-git.ts";
import { parseForEachRef } from "#server/features/repository-refs/git/parse-for-each-ref.ts";
import { mapConcurrently } from "#server/features/source-control/git-host.ts";

const parentKey = "gh-merge-base";
const groupKey = "rebaseGroup";
const basesPerCount = 100;
const countsAtOnce = 4;
const largeOutput = { maxOutputBytes: 16 * 1_048_576 };

interface ListedBranch {
  readonly name: string;
  readonly tip: string;
  readonly committedAt: number;
}

interface Trunk {
  readonly name: string;
  readonly tip: string;
}

interface Placement {
  readonly parent?: string;
  readonly group?: string;
}

export function branchFamiliesFeature(
  dependencies: RepositoryDependencies & {
    readonly events: EnvironmentEventPublisher;
  },
) {
  const { command, repository } = repositoryRoutes(dependencies);
  const { coordination, events, git } = dependencies;
  return {
    routes: [
      repository(BranchFamiliesApi.read, (_, { path }) =>
        readBranchFamilies(git, path),
      ),
      command(
        BranchFamiliesApi.arrange,
        unlockedSettlePolicy,
        async ({ names, place, repositoryId, worktreePath }, runner) => {
          if (
            place._tag === "Parent" &&
            (await readBranchTarget(runner, worktreePath, place.name)) ===
              undefined
          )
            throw repositoryRejected(
              "Missing",
              `${place.name} no longer exists.`,
            );
          await uninterruptible(() =>
            writeBranchConfig(
              runner,
              coordination,
              worktreePath,
              names.filter(
                (name) => place._tag === "Group" || name !== place.name,
              ),
              placementConfig(place),
            ),
          );
          events.publishChanged([repositoryId], "Refs");
          return {};
        },
      ),
    ],
  } satisfies EnvironmentFeature;
}

function placementConfig(place: ArrangeBranches["place"]) {
  return place._tag === "Parent"
    ? { [parentKey]: place.name, [groupKey]: undefined }
    : { [groupKey]: place.name ?? undefined };
}

async function readBranchFamilies(
  git: GitCommandRunner,
  directory: string,
): Promise<BranchFamilies> {
  const [{ branches, trunk }, placements] = await Promise.all([
    listBranches(git, directory),
    readPlacements(git, directory),
  ]);
  const ancestors =
    trunk === undefined
      ? new Map<string, string>()
      : await nearestAncestors(git, directory, branches, trunk);
  const parents = resolveParents(branches, trunk, placements, ancestors);
  const counts = await countCommits(git, directory, branches, trunk, parents);
  return {
    ...(trunk === undefined ? {} : { trunk: trunk.name }),
    branches: branches.map(({ name, committedAt }) => {
      const parent = parents.get(name);
      const group = BranchGroupName.safeParse(placements.get(name)?.group).data;
      return {
        name,
        committedAt,
        ...(parent === undefined ? {} : { parent }),
        ...(group === undefined ? {} : { group }),
        ...counts.get(name),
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
        "refs/heads",
        "refs/remotes/**/HEAD",
      ],
      largeOutput,
    ),
  );
  const branches = refs
    .flatMap(([ref = "", tip = "", committedAt = ""]): ListedBranch[] =>
      ref.startsWith("refs/heads/")
        ? [
            {
              name: ref.slice("refs/heads/".length),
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
  const trunk: Trunk | undefined =
    defaults.find(({ remote }) => remote === "refs/remotes/origin/") ??
    defaults[0] ??
    branches.find(({ name }) => name === "main") ??
    branches.find(({ name }) => name === "master");
  return { branches, trunk };
}

async function readPlacements(git: GitCommandRunner, directory: string) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "config",
      "--local",
      "--get-regexp",
      `^branch\\..*\\.(${parentKey}|${groupKey.toLowerCase()})$`,
    ],
    { ...largeOutput, exitCodes: [0, 1] },
  );
  const placements = new Map<string, Placement>();
  for (const line of output.split("\n")) {
    const [, name, key, value] =
      /^branch\.(.+)\.(gh-merge-base|rebasegroup) (.+)$/.exec(line) ?? [];
    if (name !== undefined)
      placements.set(name, {
        ...placements.get(name),
        [key === parentKey ? "parent" : "group"]: value,
      });
  }
  return placements;
}

async function nearestAncestors(
  git: GitCommandRunner,
  directory: string,
  branches: readonly ListedBranch[],
  trunk: Trunk,
) {
  const output = await withoutGitFailure(
    runRepositoryGit(
      git,
      directory,
      [
        "rev-list",
        "--first-parent",
        "--parents",
        "--branches",
        "--not",
        trunk.tip,
      ],
      largeOutput,
    ),
  );
  const firstParents = new Map(
    (output ?? "").split("\n").map((line) => {
      const [commit = "", parent] = line.split(" ");
      return [commit, parent] as const;
    }),
  );
  const tips = new Map(
    branches
      .toSorted((left, right) => (left.name < right.name ? 1 : -1))
      .map(({ name, tip }) => [tip, name]),
  );
  return new Map(
    branches.flatMap(({ name, tip }) => {
      let commit = firstParents.get(tip);
      while (commit !== undefined && firstParents.has(commit)) {
        const ancestor = tips.get(commit);
        if (ancestor !== undefined) return [[name, ancestor] as const];
        commit = firstParents.get(commit);
      }
      return [];
    }),
  );
}

function resolveParents(
  branches: readonly ListedBranch[],
  trunk: Trunk | undefined,
  placements: ReadonlyMap<string, Placement>,
  ancestors: ReadonlyMap<string, string>,
) {
  const names = new Set(branches.map(({ name }) => name));
  const parents = new Map<string, string>();
  const place = (name: string, parent: string | undefined) => {
    if (
      parent === undefined ||
      parent === trunk?.name ||
      name === trunk?.name ||
      !names.has(parent)
    )
      return;
    for (
      let above: string | undefined = parent;
      above !== undefined;
      above = parents.get(above)
    )
      if (above === name) return;
    parents.set(name, parent);
  };
  const chosen = (name: string) => placements.get(name)?.parent;
  for (const { name } of branches) place(name, chosen(name));
  for (const { name } of branches)
    if (!parents.has(name) && chosen(name) !== trunk?.name)
      place(name, ancestors.get(name));
  return parents;
}

async function countCommits(
  git: GitCommandRunner,
  directory: string,
  branches: readonly ListedBranch[],
  trunk: Trunk | undefined,
  parents: ReadonlyMap<string, string>,
) {
  const tips = new Map(branches.map(({ name, tip }) => [name, tip]));
  const byBase = Map.groupBy(
    branches.map(({ name }) => name),
    (name) => tips.get(parents.get(name) ?? "") ?? trunk?.tip,
  );
  const bases = [...byBase].flatMap(([base, names]) =>
    base === undefined ? [] : [{ base, names }],
  );
  const batches = Array.from(
    { length: Math.ceil(bases.length / basesPerCount) },
    (_, index) =>
      bases.slice(index * basesPerCount, (index + 1) * basesPerCount),
  );
  const counted = await mapConcurrently(batches, countsAtOnce, (batch) =>
    countBatch(git, directory, batch),
  );
  return new Map(counted.flat());
}

async function countBatch(
  git: GitCommandRunner,
  directory: string,
  batch: readonly {
    readonly base: string;
    readonly names: readonly string[];
  }[],
) {
  const columns = new Map(
    batch.flatMap(({ names }, column) => names.map((name) => [name, column])),
  );
  const output = await withoutGitFailure(
    runRepositoryGit(
      git,
      directory,
      [
        "for-each-ref",
        `--format=%(refname)${batch.map(({ base }) => `%00%(ahead-behind:${base})`).join("")}`,
        "--stdin",
      ],
      {
        ...largeOutput,
        input: `${[...columns.keys()].map(branchRef).join("\n")}\n`,
      },
    ),
  );
  return parseForEachRef(output ?? "").flatMap(([ref = "", ...counts]) => {
    const name = ref.slice("refs/heads/".length);
    const count = counts[columns.get(name) ?? -1];
    if (count === undefined) return [];
    const [ahead = 0, behind = 0] = count.split(" ").map(Number);
    return [[name, { ahead, behind }] as const];
  });
}

async function withoutGitFailure<Value>(running: Promise<Value>) {
  try {
    return await running;
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    return undefined;
  }
}

export function followRenamedParent(
  git: GitCommandRunner,
  directory: string,
  name: string,
  newName: string,
) {
  return withoutGitFailure(
    (async () => {
      for (const [child, { parent }] of await readPlacements(git, directory))
        if (parent === name)
          await runRepositoryGit(git, directory, [
            "config",
            "--local",
            `branch.${child}.${parentKey}`,
            newName,
          ]);
    })(),
  );
}

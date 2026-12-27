import type { RepositoryWorktree } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type RemoveWorktree,
  type RepositoryWorktreeStatus,
  RepositoryWorktreesApi,
  type WorktreeRejected,
  type WorktreeTarget,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
  uninterruptible,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { gitConfigSettingRoutes } from "#server/features/git-config-settings/git-config-setting.ts";
import { refCommand } from "#server/features/repository-refs/git/ref-git.ts";
import {
  openWorktree,
  worktreeCommand,
  worktreePolicy,
} from "#server/features/repository-worktrees/create-worktree.ts";
import {
  confirmRemoval,
  countChanges,
} from "#server/features/repository-worktrees/worktree-changes.ts";
import {
  readWorktreeFolder,
  type WorktreePaths,
  worktreeLocationSetting,
} from "#server/features/repository-worktrees/worktree-location.ts";
import {
  newBranchWorktreeSetting,
  switchToNewBranchSetting,
} from "#server/features/repository-worktrees/worktree-settings.ts";
import { readWorktrees } from "#server/repository/repository-access.ts";
import {
  type RepositoryCoordination,
  type RepositoryWritePolicy,
  withRemoteLock,
} from "#server/repository/repository-coordination.ts";

const removedWorktreePolicy: RepositoryWritePolicy = {
  name: "remove the worktree",
  locks: ["worktree"],
  duringOperation: "proceed",
  duringAmend: "proceed",
};

export function repositoryWorktreesFeature(
  dependencies: RepositoryDependencies & {
    readonly events: EnvironmentEventPublisher;
    readonly paths: WorktreePaths;
  },
): EnvironmentFeature {
  const { command, query } = repositoryRoutes(dependencies);
  const { coordination } = dependencies;
  const api = RepositoryWorktreesApi;
  return {
    routes: [
      ...gitConfigSettingRoutes(worktreeLocationSetting, dependencies),
      ...gitConfigSettingRoutes(newBranchWorktreeSetting, dependencies),
      ...gitConfigSettingRoutes(switchToNewBranchSetting, dependencies),
      query(api.status, (input, git) =>
        readWorktreeStatus(git, input.worktreePath),
      ),
      query(api.folder, async (input, git) => ({
        path: await readWorktreeFolder(
          git,
          dependencies.paths,
          input.worktreePath,
        ),
      })),
      command(
        api.create,
        { name: "create a worktree", locks: [], duringOperation: "proceed" },
        (input, git) => openWorktree(git, dependencies, input),
      ),
      command(api.remove, withRemoteLock(worktreePolicy, true), (input, git) =>
        removeWorktree(git, coordination, input),
      ),
      command(api.unlock, worktreePolicy, (input, git) =>
        unlockWorktree(git, input),
      ),
    ],
  };
}

export async function readWorktreeStatus(
  git: GitCommandRunner,
  directory: string,
): Promise<RepositoryWorktreeStatus> {
  const worktrees = (await readWorktrees(git, directory)).filter(
    (worktree) => worktree.missing !== true,
  );
  return {
    worktrees: await mapWithConcurrency(worktrees, 4, async (worktree) => ({
      path: worktree.path,
      ...(await countChanges(git, worktree.path)),
    })),
  };
}

export async function removeWorktree(
  git: GitCommandRunner,
  coordination: Pick<RepositoryCoordination, "run">,
  command: Omit<RemoveWorktree, "repositoryId">,
) {
  const worktrees = await readWorktrees(git, command.worktreePath);
  const worktree = findRemovable(worktrees, command);
  if (worktree === undefined) return {};
  const main = worktrees.find((candidate) => candidate.main)?.path;
  const remove = () => removeFound(git, command, worktree, main);
  return worktree.missing
    ? remove()
    : coordination.run(worktree.path, removedWorktreePolicy, remove);
}

async function removeFound(
  git: GitCommandRunner,
  command: Omit<RemoveWorktree, "repositoryId">,
  worktree: RepositoryWorktree,
  main: string | undefined,
) {
  if (
    worktree.head.branch === undefined &&
    (await commitsOnNoBranch(git, command.worktreePath, worktree.head.commit))
  )
    throw rejected("Unsaved");
  const { force } = await confirmRemoval(
    git,
    worktree,
    main,
    command.confirmation,
  );
  await uninterruptible(() =>
    runRepositoryGit(
      git,
      command.worktreePath,
      ["worktree", "remove", ...(force ? ["--force"] : []), worktree.path],
      worktreeCommand,
    ),
  );
  return {};
}

export async function unlockWorktree(
  git: GitCommandRunner,
  command: WorktreeTarget,
) {
  const worktree = findTarget(
    await readWorktrees(git, command.worktreePath),
    command,
  );
  if (worktree?.locked === undefined) return {};
  await runRepositoryGit(
    git,
    command.worktreePath,
    ["worktree", "unlock", worktree.path],
    refCommand,
  );
  return {};
}

function findRemovable(
  worktrees: readonly RepositoryWorktree[],
  command: Omit<WorktreeTarget, "repositoryId">,
) {
  const worktree = findTarget(worktrees, command);
  if (worktree === undefined) return undefined;
  if (worktree.main) throw rejected("Main");
  if (worktree.path === command.worktreePath) throw rejected("Current");
  if (worktree.locked !== undefined) throw rejected("Locked");
  return worktree;
}

function findTarget(
  worktrees: readonly RepositoryWorktree[],
  { target }: Omit<WorktreeTarget, "repositoryId">,
) {
  return worktrees.find((worktree) => worktree.path === target);
}

async function commitsOnNoBranch(
  git: GitCommandRunner,
  directory: string,
  commit: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "rev-list",
      "--max-count=1",
      commit,
      "--not",
      "--branches",
      "--tags",
      "--remotes",
    ],
    refCommand,
  );
  return output.trim().length > 0;
}

async function mapWithConcurrency<Item, Result>(
  items: readonly Item[],
  limit: number,
  map: (item: Item) => Promise<Result>,
) {
  const results: Result[] = new Array(items.length);
  let next = 0;
  const work = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await map(items[index] as Item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, work),
  );
  return results;
}

function rejected(reason: WorktreeRejected["reason"]): WorktreeRejected {
  return { _tag: "WorktreeRejected", reason };
}

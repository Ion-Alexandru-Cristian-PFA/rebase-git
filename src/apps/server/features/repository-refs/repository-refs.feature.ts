import {
  type CreateRepositoryBranch,
  RepositoryBranchesApi,
  type RepositoryBranchesOperationFailure,
  type SetBranchUpstream,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryTagsApi } from "#contracts/repository-refs/repository-tags.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { acquireBranchTracking } from "#server/features/repository-refs/git/branch-tracking.ts";
import { branchWriteFailed } from "#server/features/repository-refs/git/branches/branch-failures.ts";
import {
  readBranchTarget,
  readLocalBranch,
  requireRemoteBranch,
  requireValidBranchName,
  setUpstreamArguments,
} from "#server/features/repository-refs/git/branches/branch-git.ts";
import {
  deleteBranches,
  readUnmergedBranches,
} from "#server/features/repository-refs/git/branches/delete-branches.ts";
import { renameBranch } from "#server/features/repository-refs/git/branches/rename-branch.ts";
import { restoreBranches } from "#server/features/repository-refs/git/branches/restore-branches.ts";
import { checkoutRepositoryRef } from "#server/features/repository-refs/git/checkout-repository-ref.ts";
import { readRepositoryRefs } from "#server/features/repository-refs/git/read-repository-refs.ts";
import { refCommand } from "#server/features/repository-refs/git/ref-git.ts";
import {
  createTag,
  deleteTags,
  readTagAnnotation,
} from "#server/features/repository-refs/git/repository-tags.ts";
import type { RepositoryChangePublisher } from "#server/features/repository-refs/repository-change-publisher.ts";
import { openWorktree } from "#server/features/repository-worktrees/create-worktree.ts";
import type { WorktreePaths } from "#server/features/repository-worktrees/worktree-location.ts";
import { createsBranchesInWorktrees } from "#server/features/repository-worktrees/worktree-settings.ts";
import type { RepositoryAccess } from "#server/repository/repository-access.ts";
import {
  type RepositoryWritePolicy,
  withRemoteLock,
} from "#server/repository/repository-coordination.ts";

const branchPolicy: RepositoryWritePolicy = {
  name: "branch",
  locks: ["refs"],
  duringOperation: "proceed",
};

const tagPolicy: RepositoryWritePolicy = {
  name: "tag",
  locks: ["refs"],
  duringOperation: "proceed",
};

export function acquireRepositoryRefsFeature(
  dependencies: RepositoryDependencies & {
    readonly events: EnvironmentEventPublisher;
    readonly changes: RepositoryChangePublisher;
    readonly paths: WorktreePaths;
  },
) {
  const { access, coordination, git, changes } = dependencies;
  const tracking = acquireBranchTracking(dependencies);
  const { command, query, repository } = repositoryRoutes(dependencies);
  const branches = RepositoryBranchesApi;
  const feature: EnvironmentFeature = {
    routes: [
      repository(RepositoryRefsApi.read, async (_, entry) => {
        await changes.watch(entry);
        return readRepositoryRefs(git, entry, tracking);
      }),
      command(
        RepositoryRefsApi.checkout,
        (input) =>
          withRemoteLock(
            {
              name: "checkout",
              locks: ["refs", "worktree"],
              duringOperation: "block",
            },
            input.target._tag === "RemoteBranch",
          ),
        (input, git) =>
          checkoutRepositoryRef(git, access, dependencies.lfs, input),
      ),
      command(
        branches.create,
        { ...branchPolicy, locks: [] },
        async (input, git) => {
          const { inWorktree, name, startPoint, track, ...scope } = input;
          if (
            !(
              inWorktree ??
              (await createsBranchesInWorktrees(git, input.worktreePath))
            )
          )
            return coordination.run(
              input.worktreePath,
              withRemoteLock(branchPolicy, track !== undefined),
              () => createBranch(git, access, input),
            );
          await openWorktree(git, dependencies, {
            ...scope,
            start: { _tag: "NewBranch", name, startPoint, track },
          });
          const worktrees = await access.worktrees(input.worktreePath);
          return readLocalBranch(git, input.worktreePath, worktrees, name);
        },
      ),
      command(branches.rename, branchPolicy, (input, git) =>
        renameBranch(git, access, input),
      ),
      command(
        branches.setUpstream,
        withRemoteLock(branchPolicy, true),
        (input, git) => setUpstream(git, access, input),
      ),
      command(
        branches.delete,
        (input) =>
          withRemoteLock(
            branchPolicy,
            !input.force ||
              input.branches.some(({ remote }) => remote !== undefined),
          ),
        (input, git) => deleteBranches(git, access, input),
      ),
      command(branches.restore, branchPolicy, (input, git) =>
        restoreBranches(git, input),
      ),
      query(branches.unmerged, (input, git) =>
        readUnmergedBranches(git, input),
      ),
      command(RepositoryTagsApi.create, tagPolicy, (input, git) =>
        createTag(git, input),
      ),
      command(
        RepositoryTagsApi.delete,
        (input) => withRemoteLock(tagPolicy, input.remote !== undefined),
        (input, git) => deleteTags(git, input),
      ),
      query(RepositoryTagsApi.annotation, (input, git) =>
        readTagAnnotation(git, input),
      ),
    ],
  };
  return { feature, close: tracking.close };
}

async function createBranch(
  git: GitCommandRunner,
  access: RepositoryAccess,
  command: CreateRepositoryBranch,
) {
  const { name, startPoint, track, worktreePath } = command;
  await requireValidBranchName(git, worktreePath, name);
  if (track !== undefined) await requireRemoteBranch(git, worktreePath, track);
  try {
    await runRepositoryGit(
      git,
      worktreePath,
      ["branch", "--no-track", name, startPoint],
      refCommand,
    );
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    throw /not a valid object name/i.test(error.detail)
      ? ({
          _tag: "RefMissing",
          name: startPoint,
        } satisfies RepositoryBranchesOperationFailure)
      : branchWriteFailed(error, name);
  }
  if (track !== undefined)
    try {
      await runRepositoryGit(
        git,
        worktreePath,
        setUpstreamArguments(name, track),
        refCommand,
      );
    } catch (error) {
      throw isGitFailed(error) ? branchWriteFailed(error, name) : error;
    }
  const worktrees = await access.worktrees(worktreePath);
  return readLocalBranch(git, worktreePath, worktrees, name);
}

async function setUpstream(
  git: GitCommandRunner,
  access: RepositoryAccess,
  { name, upstream, worktreePath }: SetBranchUpstream,
) {
  if ((await readBranchTarget(git, worktreePath, name)) === undefined)
    throw {
      _tag: "RefMissing",
      name,
    } satisfies RepositoryBranchesOperationFailure;
  if (upstream !== null) await requireRemoteBranch(git, worktreePath, upstream);
  try {
    await runRepositoryGit(
      git,
      worktreePath,
      upstream === null
        ? ["branch", "--unset-upstream", name]
        : setUpstreamArguments(name, upstream),
      refCommand,
    );
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    if (upstream !== null || !/no upstream information/i.test(error.detail))
      throw branchWriteFailed(error, name);
  }
  const worktrees = await access.worktrees(worktreePath);
  return readLocalBranch(git, worktreePath, worktrees, name);
}

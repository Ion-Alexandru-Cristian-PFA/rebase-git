import { z } from "zod";
import {
  repositoryCommand,
  repositoryQuery,
} from "#contracts/environment-connection/environment-route.contract.ts";
import {
  ObjectId,
  RefName,
  RepositoryPath,
  WorktreeScope,
} from "#contracts/git/git-values.contract.ts";
import {
  BranchUpstreamTarget,
  RepositoryBranchesOperationFailure,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  CheckoutRejected,
  CheckoutStashKept,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  booleanSettingRoutes,
  settingRoutes,
} from "#contracts/settings/setting-routes.contract.ts";

export const WorktreeChanges = z.object({
  path: RepositoryPath,
  unstaged: z.int().nonnegative(),
  staged: z.int().nonnegative(),
});
export type WorktreeChanges = z.infer<typeof WorktreeChanges>;

export const RepositoryWorktreeStatus = z.object({
  worktrees: z.array(WorktreeChanges).max(256).readonly(),
});
export type RepositoryWorktreeStatus = z.infer<typeof RepositoryWorktreeStatus>;

export const WorktreeLocation = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("Rebase") }),
  z.object({ _tag: z.literal("NextToProject") }),
  z.object({ _tag: z.literal("Folder"), path: RepositoryPath }),
]);
export type WorktreeLocation = z.infer<typeof WorktreeLocation>;

const RepositoryWorktreeLocation = z.object({
  repository: WorktreeLocation.nullable(),
  server: WorktreeLocation,
});
export type RepositoryWorktreeLocation = z.infer<
  typeof RepositoryWorktreeLocation
>;

export const WorktreeStart = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("Branch"), name: RefName }),
  z.object({
    _tag: z.literal("NewBranch"),
    name: RefName,
    startPoint: ObjectId,
    track: BranchUpstreamTarget.optional(),
  }),
]);
export type WorktreeStart = z.infer<typeof WorktreeStart>;

export const CreateWorktree = z.object({
  ...WorktreeScope.shape,
  path: RepositoryPath.optional(),
  start: WorktreeStart,
});
export type CreateWorktree = z.infer<typeof CreateWorktree>;

export const WorktreeCreated = z.object({
  worktreePath: RepositoryPath,
  mainBranch: RefName.exactOptional(),
  stash: ObjectId.exactOptional(),
  skippedFiles: z.int().positive().exactOptional(),
});
export type WorktreeCreated = z.infer<typeof WorktreeCreated>;

export const WorktreeTarget = z.object({
  ...WorktreeScope.shape,
  target: RepositoryPath,
});
export type WorktreeTarget = z.infer<typeof WorktreeTarget>;

export const RemoveWorktree = z.object({
  ...WorktreeTarget.shape,
  confirmation: z.union([z.literal("prune"), z.hash("sha256")]).optional(),
});
export type RemoveWorktree = z.infer<typeof RemoveWorktree>;

export const WorktreeRejected = z.object({
  _tag: z.literal("WorktreeRejected"),
  reason: z.enum([
    "FolderExists",
    "NotAbsolute",
    "Locked",
    "Main",
    "Current",
    "Unsaved",
    "NoDefaultBranch",
  ]),
});
export type WorktreeRejected = z.infer<typeof WorktreeRejected>;

const FilesToLose = z.object({
  paths: z.array(RepositoryPath).max(1_000).readonly(),
  count: z.int().nonnegative(),
});

export const WorktreeChanged = z.object({
  _tag: z.literal("WorktreeChanged"),
  uncommitted: FilesToLose,
  ignored: FilesToLose,
  fingerprint: z.hash("sha256"),
});
export type WorktreeChanged = z.infer<typeof WorktreeChanged>;

export const RepositoryWorktreesApi = {
  status: repositoryQuery("repositories/worktrees/status", {
    request: WorktreeScope,
    success: RepositoryWorktreeStatus,
  }),
  folder: repositoryQuery("repositories/worktrees/folder", {
    request: WorktreeScope,
    success: z.object({ path: RepositoryPath }),
  }),
  create: repositoryCommand("repositories/worktrees/create", {
    request: CreateWorktree,
    success: WorktreeCreated,
    failure: z.discriminatedUnion("_tag", [
      WorktreeRejected,
      CheckoutRejected,
      CheckoutStashKept,
      RepositoryBranchesOperationFailure,
    ]),
  }),
  remove: repositoryCommand("repositories/worktrees/remove", {
    request: RemoveWorktree,
    success: z.object({}),
    failure: z.discriminatedUnion("_tag", [WorktreeRejected, WorktreeChanged]),
  }),
  unlock: repositoryCommand("repositories/worktrees/unlock", {
    request: WorktreeTarget,
    success: z.object({}),
  }),
};

export const WorktreeLocationApi = settingRoutes("worktree-location", {
  value: WorktreeLocation,
  choice: WorktreeLocation,
  repository: RepositoryWorktreeLocation,
});

export const NewBranchWorktreeApi = booleanSettingRoutes("new-branch-worktree");

export const SwitchToNewBranchApi = booleanSettingRoutes(
  "switch-to-new-branch",
);

import { z } from "zod";
import {
  repositoryCommand,
  repositoryQuery,
} from "#contracts/environment-connection/environment-route.contract.ts";
import {
  RefName,
  RepositoryId,
  WorktreeScope,
} from "#contracts/git/git-values.contract.ts";

export const maximumBranches = 10_000;

export const BranchGroupName = z
  .string()
  .max(80)
  .regex(/^\S(?:.*\S)?$/);
export type BranchGroupName = z.infer<typeof BranchGroupName>;

export const BranchDetails = z.object({
  name: RefName,
  group: BranchGroupName.exactOptional(),
  committedAt: z.int(),
  ahead: z.int().nonnegative().exactOptional(),
  behind: z.int().nonnegative().exactOptional(),
});
export type BranchDetails = z.infer<typeof BranchDetails>;

export const RepositoryBranchDetails = z.object({
  trunk: RefName.exactOptional(),
  branches: z.array(BranchDetails).max(maximumBranches).readonly(),
});
export type RepositoryBranchDetails = z.infer<typeof RepositoryBranchDetails>;

export const GroupBranches = z.object({
  ...WorktreeScope.shape,
  names: z.array(RefName).min(1).max(maximumBranches).readonly(),
  group: BranchGroupName.nullable(),
});
export type GroupBranches = z.infer<typeof GroupBranches>;

export const BranchDetailsApi = {
  read: repositoryQuery("repositories/branch-details", {
    request: z.object({ repositoryId: RepositoryId }),
    success: RepositoryBranchDetails,
  }),
  group: repositoryCommand("repositories/branch-details/group", {
    request: GroupBranches,
    success: z.object({}),
  }),
};

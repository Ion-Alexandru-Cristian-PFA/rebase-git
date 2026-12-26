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
  createdAt: z.int(),
});
export type BranchDetails = z.infer<typeof BranchDetails>;

export const RepositoryBranchDetails = z.object({
  trunk: RefName.exactOptional(),
  groups: z.array(BranchGroupName).max(maximumBranches).readonly(),
  branches: z.array(BranchDetails).max(maximumBranches).readonly(),
});
export type RepositoryBranchDetails = z.infer<typeof RepositoryBranchDetails>;

export const GroupBranches = z.object({
  ...WorktreeScope.shape,
  names: z.array(RefName).min(1).max(maximumBranches).readonly(),
  group: BranchGroupName.nullable(),
  renames: BranchGroupName.exactOptional(),
});
export type GroupBranches = z.infer<typeof GroupBranches>;

export const OrderBranchGroups = z.object({
  ...WorktreeScope.shape,
  groups: z.array(BranchGroupName).max(maximumBranches).readonly(),
});
export type OrderBranchGroups = z.infer<typeof OrderBranchGroups>;

export const BranchDetailsApi = {
  read: repositoryQuery("repositories/branch-details", {
    request: z.object({ repositoryId: RepositoryId }),
    success: RepositoryBranchDetails,
  }),
  group: repositoryCommand("repositories/branch-details/group", {
    request: GroupBranches,
    success: z.object({}),
  }),
  order: repositoryCommand("repositories/branch-details/order", {
    request: OrderBranchGroups,
    success: z.object({}),
  }),
};

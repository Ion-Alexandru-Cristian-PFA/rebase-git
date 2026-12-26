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

export const FamilyBranch = z.object({
  name: RefName,
  parent: RefName.exactOptional(),
  group: BranchGroupName.exactOptional(),
  committedAt: z.int(),
  ahead: z.int().nonnegative().exactOptional(),
  behind: z.int().nonnegative().exactOptional(),
});
export type FamilyBranch = z.infer<typeof FamilyBranch>;

export const BranchFamilies = z.object({
  trunk: RefName.exactOptional(),
  branches: z.array(FamilyBranch).max(maximumBranches).readonly(),
});
export type BranchFamilies = z.infer<typeof BranchFamilies>;

export const ArrangeBranches = z.object({
  ...WorktreeScope.shape,
  names: z.array(RefName).min(1).max(maximumBranches).readonly(),
  place: z.discriminatedUnion("_tag", [
    z.object({ _tag: z.literal("Parent"), name: RefName }),
    z.object({ _tag: z.literal("Group"), name: BranchGroupName.nullable() }),
  ]),
});
export type ArrangeBranches = z.infer<typeof ArrangeBranches>;

export const BranchFamiliesApi = {
  read: repositoryQuery("repositories/branch-families", {
    request: z.object({ repositoryId: RepositoryId }),
    success: BranchFamilies,
  }),
  arrange: repositoryCommand("repositories/branch-families/arrange", {
    request: ArrangeBranches,
    success: z.object({}),
  }),
};

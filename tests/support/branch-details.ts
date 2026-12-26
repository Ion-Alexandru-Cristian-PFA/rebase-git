import { vi } from "vite-plus/test";
import {
  type BranchDetails,
  BranchDetailsApi,
  type GroupBranches,
} from "#contracts/branch-details/branch-details.contract.ts";
import {
  type LocalBranch,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type RepositoryWorktreeStatus,
  RepositoryWorktreesApi,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { respond } from "#tests-support/fake-requests.ts";
import { commitId, mainPath, repositoryRefs } from "#tests-support/fixtures.ts";

export interface FakeBranch extends BranchDetails {
  readonly ref?: Partial<LocalBranch>;
}

export function branchDetails(
  name: string,
  branch: Partial<FakeBranch> = {},
): FakeBranch {
  return { name, committedAt: 0, ...branch };
}

export function fakeBranchDetails(
  initial: readonly FakeBranch[],
  publish: () => void,
  worktrees: RepositoryWorktreeStatus["worktrees"] = [],
) {
  let branches = initial;
  const grouped =
    vi.fn<(moved: Pick<GroupBranches, "names" | "group">) => void>();
  return {
    grouped,
    routes: [
      respond(RepositoryRefsApi.read, async () =>
        repositoryRefs({
          branches: branches.map(({ name, ref }) => ({
            name,
            target: commitId,
            ...(name === "main" ? { worktreePath: mainPath } : {}),
            ...ref,
          })),
        }),
      ),
      respond(RepositoryRefsApi.checkout, async ({ worktreePath }) => ({
        head: { branch: "main", commit: commitId },
        stash: "none" as const,
        worktreePath,
      })),
      respond(RepositoryWorktreesApi.status, async () => ({ worktrees })),
      respond(BranchDetailsApi.read, async () => ({
        trunk: "main",
        branches: branches.map(({ ref: _, ...branch }) => branch),
      })),
      respond(BranchDetailsApi.group, async ({ names, group }) => {
        grouped({ names, group });
        branches = branches.map(({ group: old, ...branch }) => {
          const next = names.includes(branch.name) ? group : old;
          return next ? { ...branch, group: next } : branch;
        });
        publish();
        return {};
      }),
    ],
  };
}

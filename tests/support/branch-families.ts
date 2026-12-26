import { vi } from "vite-plus/test";
import {
  type ArrangeBranches,
  BranchFamiliesApi,
  type FamilyBranch,
} from "#contracts/branch-families/branch-families.contract.ts";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryWorktreesApi } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { respond } from "#tests-support/fake-requests.ts";
import { commitId, mainPath, repositoryRefs } from "#tests-support/fixtures.ts";

type Arrangement = Pick<ArrangeBranches, "names" | "place">;

export function familyBranch(
  name: string,
  branch: Partial<FamilyBranch> = {},
): FamilyBranch {
  return { name, committedAt: 0, ...branch };
}

export function fakeBranchFamilies(
  initial: readonly FamilyBranch[],
  publish: () => void,
) {
  let branches = initial;
  const change = (next: readonly FamilyBranch[]) => {
    branches = next;
    publish();
  };
  const arranged = vi.fn<(arrangement: Arrangement) => void>();
  return {
    arranged,
    routes: [
      respond(RepositoryRefsApi.read, async () =>
        repositoryRefs({
          branches: branches.map(({ name }) =>
            name === "main"
              ? { name, target: commitId, worktreePath: mainPath }
              : { name, target: commitId },
          ),
        }),
      ),
      respond(RepositoryRefsApi.checkout, async ({ worktreePath }) => ({
        head: { branch: "main", commit: commitId },
        stash: "none" as const,
        worktreePath,
      })),
      respond(RepositoryWorktreesApi.status, async () => ({ worktrees: [] })),
      respond(RepositoryBranchesApi.create, async ({ name }) => {
        change([...branches, familyBranch(name)]);
        return { name, target: commitId };
      }),
      respond(BranchFamiliesApi.read, async () => ({
        trunk: "main",
        branches,
      })),
      respond(BranchFamiliesApi.arrange, async ({ names, place }) => {
        arranged({ names, place });
        change(
          branches.map((branch) =>
            names.includes(branch.name) ? placed(branch, place) : branch,
          ),
        );
        return {};
      }),
    ],
  };
}

function placed(
  { group: _, parent, ...branch }: FamilyBranch,
  place: Arrangement["place"],
): FamilyBranch {
  if (place._tag === "Parent")
    return place.name === "main" ? branch : { ...branch, parent: place.name };
  return {
    ...branch,
    ...(parent === undefined ? {} : { parent }),
    ...(place.name === null ? {} : { group: place.name }),
  };
}

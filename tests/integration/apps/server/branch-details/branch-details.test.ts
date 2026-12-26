import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { BranchDetailsApi } from "#contracts/branch-details/branch-details.contract.ts";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  commit,
  createRepository,
  fastImport,
  git,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

describe("branch details", () => {
  it("counts every branch against the default branch and puts none in a group", async () => {
    const f = await detailsFixture();

    expect(await f.read()).toEqual({
      trunk: "main",
      branches: {
        main: { ahead: 0, behind: 0 },
        stack: { ahead: 1, behind: 1 },
        "stack-top": { ahead: 3, behind: 1 },
        single: { ahead: 1, behind: 1 },
      },
    });
  });

  it("keeps a branch in its group through a rename until it is taken out", async () => {
    const f = await detailsFixture();
    const groups = async () =>
      Object.entries((await f.read()).branches).flatMap(([name, { group }]) =>
        group === undefined ? [] : [[name, group]],
      );

    await f.group(["stack", "single", "gone"], "New look");
    await f.rename("single", "renamed");
    expect(await groups()).toEqual([
      ["renamed", "New look"],
      ["stack", "New look"],
    ]);

    await f.group(["stack", "stack-top"], null);
    expect(await groups()).toEqual([["renamed", "New look"]]);
  });
});

async function detailsFixture() {
  const environment = await openTestEnvironment();
  const path = join(environment.home, "repository");
  await createRepository(path, { commits: [] });
  await fastImport(
    path,
    commit("refs/heads/main", "base", null, "") +
      commit("refs/heads/stack", "stack", ":1", "") +
      commit("refs/heads/stack-top", "top one", "refs/heads/stack", "") +
      commit("refs/heads/stack-top", "top two", undefined, "") +
      commit("refs/heads/single", "single", ":1", "") +
      commit("refs/heads/main", "main", undefined, ""),
  );
  await git(path, "reset", "--hard");
  const repositoryId = (await environment.remember(path)).id;
  const target = { repositoryId, worktreePath: path };
  const details = environment.routes(BranchDetailsApi);
  const branches = environment.routes(RepositoryBranchesApi);
  return {
    read: async () => {
      const { trunk, branches } = await details.read({ repositoryId });
      return {
        trunk,
        branches: Object.fromEntries(
          branches
            .toSorted((left, right) => (left.name < right.name ? -1 : 1))
            .map(({ name, committedAt: _, ...branch }) => [name, branch]),
        ),
      };
    },
    group: (names: readonly string[], group: string | null) =>
      details.group({ ...target, names, group }),
    rename: async (name: string, newName: string) =>
      branches.rename({
        ...target,
        name,
        newName,
        expectedTarget: await git(path, "rev-parse", name),
      }),
  };
}

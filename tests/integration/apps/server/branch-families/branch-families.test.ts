import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { BranchFamiliesApi } from "#contracts/branch-families/branch-families.contract.ts";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  commit,
  createRepository,
  fastImport,
  git,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

describe("branch families", () => {
  it("leaves branches where they are until someone places them", async () => {
    const f = await familiesFixture();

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

  it("puts branches under a chosen parent, back on the trunk and never in a circle", async () => {
    const f = await familiesFixture();

    await f.arrange(["stack-top"], { _tag: "Parent", name: "stack" });
    await f.arrange(["single"], { _tag: "Parent", name: "stack-top" });
    expect((await f.read()).branches).toMatchObject({
      "stack-top": { parent: "stack", ahead: 2, behind: 0 },
      single: { parent: "stack-top", ahead: 1, behind: 3 },
    });

    await f.arrange(["stack-top"], { _tag: "Parent", name: "main" });
    expect((await f.read()).branches["stack-top"]).toEqual({
      ahead: 3,
      behind: 1,
    });

    await f.arrange(["stack"], { _tag: "Parent", name: "single" });
    await f.arrange(["stack-top"], { _tag: "Parent", name: "stack" });
    const { branches } = await f.read();
    expect(
      ["stack", "stack-top", "single"].filter(
        (name) => branches[name]?.parent === undefined,
      ),
    ).toHaveLength(1);

    await expect(
      f.arrange(["single"], { _tag: "Parent", name: "gone" }),
    ).rejects.toMatchObject({ _tag: "RepositoryRejected", reason: "Missing" });
  });

  it("keeps groups until the branch leaves, joins a parent or the group is cleared", async () => {
    const f = await familiesFixture();
    const groups = async () =>
      Object.entries((await f.read()).branches).flatMap(([name, { group }]) =>
        group === undefined ? [] : [[name, group]],
      );

    await f.arrange(["stack", "single"], { _tag: "Group", name: "New look" });
    expect(await groups()).toEqual([
      ["single", "New look"],
      ["stack", "New look"],
    ]);

    await f.arrange(["single"], { _tag: "Parent", name: "stack" });
    expect(await groups()).toEqual([["stack", "New look"]]);

    await f.arrange(["stack"], { _tag: "Group", name: null });
    expect(await groups()).toEqual([]);
  });

  it("keeps children under a renamed parent only when asked", async () => {
    const f = await familiesFixture();
    await f.arrange(["single"], { _tag: "Parent", name: "stack" });

    await f.rename("stack", "renamed", { keepChildren: true });
    expect((await f.read()).branches.single?.parent).toBe("renamed");

    await f.rename("renamed", "again", {});
    expect((await f.read()).branches.single?.parent).toBeUndefined();
  });
});

async function familiesFixture() {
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
  const families = environment.routes(BranchFamiliesApi);
  const branches = environment.routes(RepositoryBranchesApi);
  return {
    read: async () => {
      const { trunk, branches } = await families.read({ repositoryId });
      return {
        trunk,
        branches: Object.fromEntries(
          branches
            .toSorted((left, right) => (left.name < right.name ? -1 : 1))
            .map(({ name, committedAt: _, ...branch }) => [name, branch]),
        ),
      };
    },
    arrange: (
      names: readonly string[],
      place: Parameters<typeof families.arrange>[0]["place"],
    ) => families.arrange({ ...target, names, place }),
    rename: async (
      name: string,
      newName: string,
      options: { readonly keepChildren?: boolean },
    ) =>
      branches.rename({
        ...target,
        ...options,
        name,
        newName,
        expectedTarget: await git(path, "rev-parse", name),
      }),
  };
}

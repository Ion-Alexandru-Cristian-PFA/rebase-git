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
  it("names the default branch and puts no branch in a group", async () => {
    const f = await detailsFixture();

    expect(await f.read()).toEqual({
      trunk: "main",
      groups: [],
      branches: { main: {}, stack: {}, "stack-top": {}, single: {} },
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

  it("puts a new group first and keeps the order through a rename", async () => {
    const f = await detailsFixture();
    const order = async () => (await f.read()).groups;

    await f.group(["stack", "stack-top"], "Old");
    await f.group(["single"], "Late");
    expect(await order()).toEqual(["Late", "Old"]);

    await f.order(["Old", "Late"]);
    await f.group(["stack", "stack-top"], "Renamed", "Old");
    expect(await order()).toEqual(["Renamed", "Late"]);

    await f.group(["single"], "Split");
    expect(await order()).toEqual(["Split", "Renamed"]);
  });

  it("dates a branch by when it was made, not by its commits", async () => {
    const f = await detailsFixture();
    await f.branchFrom("late", "stack");
    const made = await f.createdAt("late");
    expect(made).toBeGreaterThan(await f.committedAt("late"));

    await f.commitOn("late");
    expect(await f.createdAt("late")).toBe(made);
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
      const { trunk, groups, branches } = await details.read({ repositoryId });
      return {
        trunk,
        groups,
        branches: Object.fromEntries(
          branches
            .toSorted((left, right) => (left.name < right.name ? -1 : 1))
            .map(({ name, createdAt: _, ...branch }) => [name, branch]),
        ),
      };
    },
    group: (names: readonly string[], group: string | null, renames?: string) =>
      details.group({
        ...target,
        names,
        group,
        ...(renames === undefined ? {} : { renames }),
      }),
    order: (groups: readonly string[]) => details.order({ ...target, groups }),
    createdAt: async (name: string) =>
      (await details.read({ repositoryId })).branches.find(
        (branch) => branch.name === name,
      )?.createdAt ?? 0,
    committedAt: async (name: string) =>
      Number(await git(path, "log", "-1", "--format=%ct", name)),
    branchFrom: (name: string, start: string) =>
      git(path, "branch", name, start),
    commitOn: (name: string) =>
      fastImport(path, commit(`refs/heads/${name}`, "more", name, "")),
    rename: async (name: string, newName: string) =>
      branches.rename({
        ...target,
        name,
        newName,
        expectedTarget: await git(path, "rev-parse", name),
      }),
  };
}

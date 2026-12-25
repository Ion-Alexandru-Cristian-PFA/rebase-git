import { describe, expect, it } from "vite-plus/test";
import { sidebarRows } from "#tests-support/branches-sidebar-rows.ts";
import {
  branchScenarioRefs,
  commitId,
  mainAndTopicWorktrees,
  mainPath,
  repositoryRefs,
  repositoryStash,
  topicPath,
} from "#tests-support/fixtures.ts";
import {
  type BranchesSidebarItem,
  branchesSidebarItems,
  defaultExpandedSections,
  filterTargetRowId,
  firstDockedIndex,
  stepRow,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import {
  nextRowOfKind,
  selectRefRows,
} from "#web/features/branches-sidebar/row-selection.ts";

describe("branches sidebar state", () => {
  it("expands local branches by default and keeps remotes and tags collapsed", () => {
    const rows = sidebarRows(
      branchScenarioRefs(),
      mainPath,
      defaultExpandedSections,
      "",
    );

    expect(rows.map((row) => row.id)).toEqual([
      "section:branches",
      "ref:branches:main",
      "ref:branches:topic",
      "ref:branches:feature",
      "section:remote:origin",
      "section:remote:upstream",
      "section:tags",
    ]);
    expect(rows[1]).toMatchObject({
      current: true,
      checkout: { kind: "repository", path: mainPath },
    });
    expect(rows[2]).toMatchObject({
      current: false,
      checkout: { kind: "worktree", path: topicPath },
    });
    expect(rows[0]).toMatchObject({ count: 3, scope: "local" });
    expect(rows[4]).toMatchObject({
      count: 2,
      expanded: false,
      scope: "remote",
      title: "origin",
    });
    expect(rows[6]).toMatchObject({
      count: 1,
      expanded: false,
      scope: "tags",
      title: "Tags",
    });
  });

  it("docks every section after Local, with drafts staying in their own section", () => {
    const rows = sidebarRows(
      branchScenarioRefs(),
      mainPath,
      defaultExpandedSections,
      "",
    );
    const docked = (items: readonly BranchesSidebarItem[]) =>
      items.slice(firstDockedIndex(items)).map((item) => item.id);

    expect(docked(branchesSidebarItems(rows, "branches", undefined))).toEqual([
      "section:remote:origin",
      "section:remote:upstream",
      "section:tags",
    ]);
    expect(
      docked(branchesSidebarItems(rows, "tags", undefined)).slice(-2),
    ).toEqual(["section:tags", "ref-draft"]);
    expect(
      branchesSidebarItems(rows, undefined, undefined, "Detached at 1234567")
        .slice(0, 3)
        .map((item) => item.id),
    ).toEqual(["section:branches", "detached-head", "ref:branches:main"]);
  });

  it("moves settled branches out of Local into a Settled section docked above the remotes", () => {
    const current = branchScenarioRefs();
    const refs = {
      ...current,
      branches: current.branches.map((branch) =>
        branch.name === "feature"
          ? { ...branch, settled: "2026-10-01" }
          : branch,
      ),
    };
    const rows = sidebarRows(
      refs,
      mainPath,
      new Set([...defaultExpandedSections, "settled"]),
      "",
    );

    const items = branchesSidebarItems(rows, undefined, undefined);
    const dock = firstDockedIndex(items);
    expect(items.slice(0, dock).map((item) => item.id)).toEqual([
      "section:branches",
      "ref:branches:main",
      "ref:branches:topic",
    ]);
    expect(items.slice(dock, dock + 3).map((item) => item.id)).toEqual([
      "section:settled",
      "ref:settled:feature",
      "section:remote:origin",
    ]);
    expect(rows[3]).toMatchObject({ count: 1, scope: "settled" });
    const checkedOut = sidebarRows(
      {
        ...refs,
        worktrees: refs.worktrees.map((worktree) =>
          worktree.main
            ? { ...worktree, head: { branch: "feature", commit: commitId } }
            : worktree,
        ),
      },
      mainPath,
      defaultExpandedSections,
      "",
    ).map((row) => row.id);
    expect(checkedOut[1]).toBe("ref:branches:feature");
    expect(checkedOut).not.toContain("section:settled");
  });

  it("keeps the active branch ahead of branches in other worktrees", () => {
    const rows = sidebarRows(
      branchScenarioRefs(),
      topicPath,
      defaultExpandedSections,
      "",
    );

    expect(rows.slice(1, 4).map((row) => row.id)).toEqual([
      "ref:branches:topic",
      "ref:branches:main",
      "ref:branches:feature",
    ]);
  });

  it("expands matching sections and hides empty ones while filtering", () => {
    const rows = sidebarRows(
      branchScenarioRefs(),
      mainPath,
      defaultExpandedSections,
      "  FEAT ",
    );

    expect(rows.map((row) => row.id)).toEqual([
      "section:branches",
      "ref:branches:feature",
      "section:remote:origin",
      "ref:remote:origin:feature",
    ]);
  });

  it("finds branches by every typed word, and remote ones by their remote too", () => {
    const refs = repositoryRefs({
      branches: [{ name: "feature/login-form" }, { name: "login" }],
      remoteBranches: [{ name: "login", remote: "origin" }],
      worktrees: mainAndTopicWorktrees(),
    });
    const names = (query: string) =>
      sidebarRows(refs, mainPath, defaultExpandedSections, query)
        .filter((row) => row.kind === "ref")
        .map((row) => row.id);

    expect(names("form feat")).toEqual(["ref:branches:feature/login-form"]);
    expect(names("origin/log")).toEqual(["ref:remote:origin:login"]);
  });

  it("selects local branches, remote branches or tags by Ctrl and Shift without mixing them", () => {
    const rows = sidebarRows(
      branchScenarioRefs(),
      mainPath,
      new Set(["branches", "remote:origin", "tags"]),
      "",
    );
    const main = "ref:branches:main";
    const feature = "ref:branches:feature";
    const tag = rows.find(
      (row) => row.kind === "ref" && row.target._tag === "Tag",
    )?.id;
    const remote = rows.find(
      (row) => row.kind === "ref" && row.target._tag === "RemoteBranch",
    )?.id;
    if (tag === undefined || remote === undefined)
      throw new Error("Missing rows");

    const range = selectRefRows(rows, new Set(), main, feature, "range");
    expect([...range]).toEqual([main, "ref:branches:topic", feature]);
    expect([...selectRefRows(rows, range, feature, tag, "toggle")]).toEqual([
      tag,
    ]);
    expect([
      ...selectRefRows(rows, new Set(), main, feature, "toggle"),
    ]).toEqual([main, feature]);
    expect([...selectRefRows(rows, range, feature, remote, "toggle")]).toEqual([
      remote,
    ]);
    expect(nextRowOfKind(rows, main, 1)).toBe("ref:branches:topic");
    expect(nextRowOfKind(rows, feature, 1)).toBeUndefined();
  });

  it("resolves the filter to an exact name, then in the branch picker's order, in both views", () => {
    const refs = repositoryRefs({
      branches: [
        { name: "zeta/fix" },
        { name: "alpha/fix", worktreePath: topicPath },
        { name: "main", worktreePath: mainPath },
      ],
      remoteBranches: [{ name: "fix-remote", remote: "origin" }],
      tags: [{ name: "fix" }, { name: "v1" }],
      worktrees: mainAndTopicWorktrees(),
    });
    const target = (view: "linear" | "tree", query: string) =>
      filterTargetRowId(
        sidebarRows(refs, mainPath, defaultExpandedSections, query, {
          view,
          folders: new Map(),
        }),
        refs,
        mainPath,
        query,
      );

    for (const view of ["linear", "tree"] as const) {
      expect(target(view, "fi")).toBe("ref:branches:zeta/fix");
      expect(target(view, "fix")).toBe("ref:tags:fix");
      expect(target(view, "fix-r")).toBe("ref:remote:origin:fix-remote");
      expect(target(view, "a")).toBe("ref:branches:alpha/fix");
      expect(target(view, "ai")).toBe("ref:branches:main");
      expect(target(view, " ")).toBeUndefined();
    }
  });

  it("resolves the filter to a stash only when it is the single match", () => {
    const refs = branchScenarioRefs();
    const stashes = ["1", "2"].map((digit) =>
      repositoryStash({ oid: digit.repeat(40), name: `Backup ${digit}` }),
    );
    const target = (query: string) =>
      filterTargetRowId(
        sidebarRows(
          refs,
          mainPath,
          defaultExpandedSections,
          query,
          undefined,
          stashes,
        ),
        refs,
        mainPath,
        query,
      );

    expect(target("backup 2")).toContain("2".repeat(40));
    expect(target("backup")).toBeUndefined();
  });

  it("steps through rows without wrapping", () => {
    const rows = sidebarRows(
      branchScenarioRefs(),
      mainPath,
      new Set([...defaultExpandedSections, "tags"]),
      "",
    );

    expect(stepRow(rows, undefined, 1)).toBe("section:branches");
    expect(stepRow(rows, undefined, -1)).toBe("ref:tags:v1.0.0");
    expect(stepRow(rows, "section:branches", -1)).toBe("section:branches");
    expect(stepRow(rows, "ref:branches:feature", 1)).toBe(
      "section:remote:origin",
    );
  });

  it("lists stashes collapsed after tags, and filters them by name", () => {
    const reflog = repositoryStash({ oid: "1".repeat(40), name: "Reflog" });
    const wip = repositoryStash({ oid: "2".repeat(40), name: "WIP on main" });
    const ids = (query: string, expanded: string, list = [reflog, wip]) =>
      sidebarRows(
        branchScenarioRefs(),
        mainPath,
        new Set([expanded]),
        query,
        undefined,
        list,
      ).map((row) => row.id);

    expect(ids("", "branches").slice(-1)).toEqual(["section:stashes"]);
    expect(ids("", "stashes").slice(-3)).toEqual([
      "section:stashes",
      `stash:${reflog.oid}`,
      `stash:${wip.oid}`,
    ]);
    expect(ids("reflog", "stashes")).toEqual([
      "section:stashes",
      `stash:${reflog.oid}`,
    ]);
    expect(ids("", "branches", [])).not.toContain("section:stashes");
  });
});

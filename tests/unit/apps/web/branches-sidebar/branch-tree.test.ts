import { describe, expect, it } from "vite-plus/test";
import { sidebarRows } from "#tests-support/branches-sidebar-rows.ts";
import { repositoryRefs, worktree } from "#tests-support/fixtures.ts";
import { defaultExpandedSections } from "#web/features/branches-sidebar/branches-sidebar-state.ts";

const refs = repositoryRefs({
  branches: [
    { name: "feature/api/current", worktreePath: "/repo" },
    { name: "feature/api/other" },
    { name: "bugfix/login", worktreePath: "/linked" },
    { name: "main" },
  ],
  remoteBranches: [{ name: "feature/api/current", remote: "origin" }],
  tags: [{ name: "release/v1" }],
  worktrees: [
    worktree("/repo", "feature/api/current"),
    worktree("/linked", "bugfix/login"),
  ],
});

function tree(query = "", folders: ReadonlyMap<string, boolean> = new Map()) {
  return sidebarRows(refs, "/repo", defaultExpandedSections, query, {
    view: "tree",
    folders,
  });
}

describe("branch prefix tree", () => {
  it("sorts folders before branches and numbers by value at every level", () => {
    const rows = sidebarRows(
      {
        ...refs,
        branches: [
          { name: "alpha/zero" },
          { name: "main" },
          { name: "team-10" },
          { name: "team-2" },
          { name: "zeta/leaf" },
          { name: "alpha/nested/z" },
          { name: "alpha/beta" },
          { name: "alpha/nested/a" },
        ],
      },
      "/repo",
      defaultExpandedSections,
      "",
      {
        view: "tree",
        folders: new Map([
          ["folder:branches:alpha", true],
          ["folder:branches:alpha/nested", true],
          ["folder:branches:zeta", true],
        ]),
      },
    );
    expect(
      rows
        .filter((row) => row.kind === "ref" || row.kind === "folder")
        .map((row) => row.label),
    ).toEqual([
      "alpha",
      "nested",
      "a",
      "z",
      "beta",
      "zero",
      "zeta",
      "leaf",
      "main",
      "team-2",
      "team-10",
    ]);
  });

  it("pins the current branch above the folders under its full name", () => {
    const rows = tree();
    expect(rows.map((row) => row.id)).toEqual([
      "section:branches",
      "ref:branches:feature/api/current",
      "folder:branches:bugfix",
      "ref:branches:bugfix/login",
      "folder:branches:feature",
      "folder:branches:feature/api",
      "ref:branches:feature/api/other",
      "ref:branches:main",
      "section:remote:origin",
      "section:tags",
    ]);
    expect(rows[1]).toMatchObject({
      name: "feature/api/current",
      label: "feature/api/current",
      level: 2,
      position: 1,
      setSize: 4,
      parentId: "section:branches",
      target: { _tag: "LocalBranch", name: "feature/api/current" },
      checkout: { kind: "repository" },
    });
    expect(rows[2]).toMatchObject({
      expanded: true,
      label: "bugfix",
      level: 2,
      position: 2,
    });
  });

  it("closes the folders of a long section until they are opened", () => {
    const rows = sidebarRows(
      {
        ...refs,
        branches: Array.from({ length: 21 }, (_, index) => ({
          name: `team/${index}`,
        })),
      },
      "/repo",
      defaultExpandedSections,
      "",
      { view: "tree", folders: new Map() },
    );
    expect(rows.map((row) => row.id)).not.toContain("ref:branches:team/1");
  });

  it("respects folder collapse and reveals every matching ancestor during search", () => {
    const folders = new Map([["folder:branches:feature", false]]);
    expect(
      tree("", folders).some(
        (row) => row.id === "ref:branches:feature/api/other",
      ),
    ).toBe(false);
    const rows = tree("API/other", folders);
    expect(rows.map((row) => row.id)).toEqual([
      "section:branches",
      "folder:branches:feature",
      "folder:branches:feature/api",
      "ref:branches:feature/api/other",
    ]);
    expect(rows.at(-1)).toMatchObject({ position: 1, setSize: 1 });
  });

  it("keeps remote and tag folders separate from local folders", () => {
    const rows = sidebarRows(
      refs,
      "/repo",
      new Set(["branches", "remote:origin", "tags"]),
      "",
      {
        view: "tree",
        folders: new Map([
          ["folder:remote:origin:feature", true],
          ["folder:remote:origin:feature/api", true],
          ["folder:tags:release", true],
        ]),
      },
    );
    expect(
      rows.find((row) => row.id === "ref:remote:origin:feature/api/current"),
    ).toMatchObject({
      target: {
        _tag: "RemoteBranch",
        remote: "origin",
        name: "feature/api/current",
      },
      parentId: "folder:remote:origin:feature/api",
    });
    expect(rows.find((row) => row.id === "ref:tags:release/v1")).toMatchObject({
      target: { _tag: "Tag", name: "release/v1" },
    });
  });
});

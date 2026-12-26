import { describe, expect, it } from "vite-plus/test";
import type { FamilyBranch } from "#contracts/branch-families/branch-families.contract.ts";
import type { LocalBranch } from "#contracts/repository-refs/repository-refs.contract.ts";
import { sidebarRows } from "#tests-support/branches-sidebar-rows.ts";
import { mainPath, repositoryRefs } from "#tests-support/fixtures.ts";
import {
  localBranchesSectionId,
  settledSectionId,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";

describe("family tree", () => {
  it("puts the trunk first, then groups, then the latest families with their children", () => {
    expect(
      shown([
        { name: "main", committedAt: 1 },
        { name: "old", committedAt: 2 },
        { name: "stack", committedAt: 3 },
        { name: "stack-top", committedAt: 9, parent: "stack" },
        { name: "alone", committedAt: 8 },
        { name: "grouped", committedAt: 1, group: "Look" },
        { name: "grouped-top", committedAt: 4, parent: "grouped" },
      ]),
    ).toEqual([
      "main trunk",
      "[Look]",
      "  grouped child",
      "    grouped-top child",
      "stack heading",
      "  stack-top child",
      "alone card",
      "old card",
    ]);
  });

  it("takes a branch out of its parent's family when it is in another group", () => {
    expect(
      shown([
        { name: "stack", committedAt: 3 },
        { name: "stack-top", committedAt: 2, parent: "stack", group: "Look" },
      ]),
    ).toEqual(["[Look]", "  stack-top child", "stack card"]);
  });

  it("ignores groups while they are turned off", () => {
    expect(
      shown([{ name: "grouped", committedAt: 1, group: "Look" }], {
        groups: false,
      }),
    ).toEqual(["grouped card"]);
  });

  it("keeps a settled parent above its live children", () => {
    expect(
      shown(
        [
          { name: "stack", committedAt: 3 },
          { name: "stack-top", committedAt: 2, parent: "stack" },
          { name: "done", committedAt: 1 },
        ],
        { settled: ["stack", "done"] },
      ),
    ).toEqual(["stack heading", "  stack-top child"]);
  });

  it("shows search matches under the nearest matching ancestor, even in closed families", () => {
    expect(
      shown(
        [
          { name: "fix/base", committedAt: 3 },
          { name: "middle", committedAt: 2, parent: "fix/base" },
          { name: "fix/top", committedAt: 1, parent: "middle" },
        ],
        { closed: ["family:fix/base"], query: "fix" },
      ),
    ).toEqual(["fix/base heading", "  fix/top child"]);
  });
});

function shown(
  branches: readonly FamilyBranch[],
  {
    closed = [],
    groups = true,
    query = "",
    settled = [],
  }: {
    readonly closed?: readonly string[];
    readonly groups?: boolean;
    readonly query?: string;
    readonly settled?: readonly string[];
  } = {},
) {
  const local = branches.map(
    ({ name }): LocalBranch => ({
      name,
      ...(settled.includes(name) ? { settled: "Manual" } : {}),
    }),
  );
  return sidebarRows(
    repositoryRefs({ branches: local }),
    mainPath,
    new Set([localBranchesSectionId, settledSectionId]),
    query,
    {
      view: "families",
      folders: new Map(closed.map((id) => [id, false])),
      families: { data: { trunk: "main", branches }, groups },
    },
  ).flatMap((row) => {
    if (row.sectionId !== localBranchesSectionId) return [];
    const indent = "  ".repeat(Math.max(0, row.level - 2));
    if (row.kind === "group") return [`${indent}[${row.name}]`];
    return row.kind === "ref"
      ? [`${indent}${row.name} ${row.family?.look}`]
      : [];
  });
}

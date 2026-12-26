import { describe, expect, it } from "vite-plus/test";
import type { BranchDetails } from "#contracts/branch-details/branch-details.contract.ts";
import { sidebarRows } from "#tests-support/branches-sidebar-rows.ts";
import { mainPath, repositoryRefs } from "#tests-support/fixtures.ts";
import {
  localBranchesSectionId,
  settledSectionId,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";

const branches = [
  { name: "main", createdAt: 1, group: "Look" },
  { name: "old", createdAt: 2 },
  { name: "fix/new", createdAt: 9 },
  { name: "fix/first", createdAt: 3, group: "Look" },
  { name: "second", createdAt: 8, group: "Look" },
  { name: "slow", createdAt: 7, group: "Speed" },
];

describe("detailed rows", () => {
  it("puts the trunk first, then groups in their own order, then the other branches, newest first", () => {
    expect(shown()).toEqual([
      "main",
      "[Speed]",
      "  slow",
      "[Look]",
      "  second",
      "  fix/first",
      "fix/new",
      "old",
    ]);
  });

  it("is one flat list while groups are turned off", () => {
    expect(shown({ groups: false })).toEqual([
      "main",
      "fix/new",
      "second",
      "slow",
      "fix/first",
      "old",
    ]);
  });

  it("leaves settled branches to the Settled section", () => {
    expect(shown({ settled: ["slow", "old"] })).toEqual([
      "main",
      "[Look]",
      "  second",
      "  fix/first",
      "fix/new",
    ]);
  });

  it("finds branches inside closed groups", () => {
    const closed = ["group:Look"];
    expect(shown({ closed })).not.toContain("  second");
    expect(shown({ closed, query: "fix" })).toEqual([
      "[Look]",
      "  fix/first",
      "fix/new",
    ]);
  });
});

function shown({
  closed = [],
  groups = true,
  query = "",
  settled = [],
}: {
  readonly closed?: readonly string[];
  readonly groups?: boolean;
  readonly query?: string;
  readonly settled?: readonly string[];
} = {}) {
  const details: readonly BranchDetails[] = branches;
  return sidebarRows(
    repositoryRefs({
      branches: branches.map(({ name }) => ({
        name,
        ...(settled.includes(name) ? { settled: "Manual" } : {}),
      })),
    }),
    mainPath,
    new Set([localBranchesSectionId, settledSectionId]),
    query,
    {
      view: "details",
      folders: new Map(closed.map((id) => [id, false])),
      details: {
        data: { trunk: "main", groups: ["Speed", "Look"], branches: details },
        groups,
      },
    },
  ).flatMap((row) => {
    if (row.sectionId !== localBranchesSectionId) return [];
    const indent = "  ".repeat(Math.max(0, row.level - 2));
    return row.kind === "group"
      ? [`${indent}[${row.name}]`]
      : row.kind === "ref"
        ? [`${indent}${row.name}`]
        : [];
  });
}

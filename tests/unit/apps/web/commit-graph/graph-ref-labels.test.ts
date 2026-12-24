import { describe, expect, it } from "vite-plus/test";
import { graphRefLabels } from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import {
  appendCommitLanes,
  createCommitLaneCheckpoint,
} from "#web/features/repository-history/commit-lanes.ts";

describe("graph ref visibility", () => {
  it("shows only scoped branches ahead of local history and all refs within it", () => {
    const roots = [
      { name: "main", oid: "local", type: "branch" as const },
      { name: "origin/main", oid: "remote", type: "remote-branch" as const },
    ];
    const refs = [
      ...roots,
      { name: "parked-worktree", oid: "remote", type: "branch" as const },
      {
        name: "origin/unrelated",
        oid: "remote",
        type: "remote-branch" as const,
      },
      { name: "v1", oid: "remote", type: "tag" as const },
      { name: "older-worktree", oid: "local", type: "branch" as const },
    ];
    const { rows } = appendCommitLanes(
      createCommitLaneCheckpoint(),
      [
        { oid: "remote", parents: ["local"] },
        { oid: "local", parents: [] },
      ],
      new Map([
        ["remote", { color: 0, remote: true }],
        ["local", { color: 0, remote: false }],
      ]),
    );
    const labels = graphRefLabels(refs, rows, roots);
    expect(labels.get("remote")?.map((ref) => ref.name)).toEqual([
      "origin/main",
      "v1",
    ]);
    expect(labels.get("local")?.map((ref) => ref.name)).toEqual([
      "main",
      "older-worktree",
    ]);
  });
  it("labels a detached HEAD first and always shows the current branch", () => {
    const { rows } = appendCommitLanes(
      createCommitLaneCheckpoint(),
      [{ oid: "tip", parents: [] }],
      new Map([["tip", { color: 0, remote: true }]]),
    );
    const refs = [{ name: "topic", oid: "tip", type: "branch" as const }];
    const names = (branch: string | undefined) =>
      graphRefLabels(refs, rows, [], { branch, commit: "tip" })
        .get("tip")
        ?.map((ref) => ref.name);

    expect(names(undefined)).toEqual(["HEAD"]);
    expect(names("topic")).toEqual(["topic"]);
  });
});

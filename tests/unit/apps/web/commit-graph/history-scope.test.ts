import { describe, expect, it } from "vite-plus/test";
import type {
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  allBranches,
  automaticHistoryScope,
  historyRefKey,
  resolveHistoryScope,
  toggleHistoryRef,
} from "#web/features/commit-graph/scope/history-scope.ts";

const repositoryId = "00000000-0000-4000-8000-000000000001";
const commits = Array.from({ length: 9 }, (_, index) =>
  index.toString(16).repeat(40),
);

describe("history scope", () => {
  it("retains Custom selections missing from cached metadata until live refs arrive", () => {
    const scope = { _tag: "Custom", selections: [tag("new-tag")] } as const;
    const resolved = resolveHistoryScope(scope, refs(), "/repo", {
      removeMissingSelections: false,
    });
    expect(resolved.scope).toEqual(scope);
    expect(resolveHistoryScope(scope, refs(), "/repo").scope).toEqual(
      automaticHistoryScope,
    );
  });

  it("resolves Automatic from the active and default branch groups", () => {
    const resolved = resolveHistoryScope(
      automaticHistoryScope,
      refs(),
      "/repo",
    );

    expect(resolved.scope).toEqual(automaticHistoryScope);
    expect(resolved.selections).toEqual([local("topic"), local("main")]);
    expect(resolved.roots).toEqual([
      root("branch", "topic", 1),
      root("remote-branch", "upstream/topic", 2),
      root("branch", "main", 3),
      root("remote-branch", "upstream/main", 4),
    ]);
  });

  it("returns to Automatic after removing a temporary branch filter", () => {
    const custom = toggleHistoryRef(
      automaticHistoryScope,
      local("release"),
      refs(),
      "/repo",
    );
    const resolved = resolveHistoryScope(custom, refs(), "/repo");

    expect(custom).toEqual({
      _tag: "Custom",
      selections: [local("topic"), local("main"), local("release")],
    });
    expect(resolved.roots).toContainEqual(root("branch", "release", 5));
    expect(toggleHistoryRef(custom, local("release"), refs(), "/repo")).toEqual(
      automaticHistoryScope,
    );
  });

  it("shows every branch in place of single ones and keeps commits and tags", () => {
    const single = {
      _tag: "Custom",
      selections: [local("release"), tag("v1.0.0")],
    } as const;
    const all = toggleHistoryRef(single, allBranches, refs(), "/repo");
    const resolved = resolveHistoryScope(all, refs(), "/repo");

    expect(all).toEqual({
      _tag: "Custom",
      selections: [tag("v1.0.0"), allBranches],
    });
    expect(resolved.roots).toEqual([
      root("tag", "v1.0.0", 8),
      root("branch", "topic", 1),
      root("remote-branch", "upstream/topic", 2),
      root("branch", "main", 3),
      root("remote-branch", "upstream/main", 4),
      root("branch", "release", 5),
    ]);
    expect(resolved.selectedRefKeys).toContain(historyRefKey(local("release")));
    expect(toggleHistoryRef(all, local("release"), refs(), "/repo")).toBe(all);
    expect(toggleHistoryRef(all, allBranches, refs(), "/repo")).toEqual({
      _tag: "Custom",
      selections: [local("topic"), local("main"), tag("v1.0.0")],
    });
  });

  it("preserves a remote default when its local branch has no target", () => {
    const current = refs({
      branches: [
        {
          name: "topic",
          target: commits[1],
          upstream: upstream("upstream/topic"),
          worktreePath: "/repo",
        },
        { name: "main" },
      ],
    });

    const custom = toggleHistoryRef(
      automaticHistoryScope,
      tag("v1.0.0"),
      current,
      "/repo",
    );

    expect(custom).toEqual({
      _tag: "Custom",
      selections: [local("topic"), remote("upstream", "main"), tag("v1.0.0")],
    });
    expect(resolveHistoryScope(custom, current, "/repo").roots).toContainEqual(
      root("remote-branch", "upstream/main", 4),
    );
  });

  it("treats a local branch and its current upstream as one group", () => {
    const custom = {
      _tag: "Custom",
      selections: [local("topic")],
    } as const;
    const initial = resolveHistoryScope(custom, refs(), "/repo");

    expect(initial.selectedRefKeys).toEqual(
      new Set([
        historyRefKey(local("topic")),
        historyRefKey(remote("upstream", "topic")),
      ]),
    );

    const moved = refs({
      branches: [
        {
          name: "topic",
          target: commits[6],
          upstream: upstream("fork/topic"),
          worktreePath: "/repo",
        },
      ],
      remoteBranches: [{ name: "topic", remote: "fork", target: commits[7] }],
      remoteDefaultBranches: [],
    });

    expect(resolveHistoryScope(custom, moved, "/repo").roots).toEqual([
      root("branch", "topic", 6),
      root("remote-branch", "fork/topic", 7),
    ]);
  });

  it("selects a remote branch with every local branch tracking it", () => {
    const custom = {
      _tag: "Custom",
      selections: [remote("upstream", "main")],
    } as const;
    const resolved = resolveHistoryScope(custom, onBranch("main", 3), "/repo");

    expect(resolved.roots).toEqual([
      root("remote-branch", "upstream/main", 4),
      root("branch", "main", 3),
      root("branch", "release", 5),
    ]);
    expect(resolved.selectedRefKeys).toEqual(
      new Set([
        historyRefKey(remote("upstream", "main")),
        historyRefKey(local("main")),
        historyRefKey(local("release")),
      ]),
    );
  });

  it("removes missing selections and returns to Automatic when none remain", () => {
    const current = {
      _tag: "Custom",
      selections: [local("deleted"), tag("missing")],
    } as const;

    expect(resolveHistoryScope(current, refs(), "/repo").scope).toEqual(
      automaticHistoryScope,
    );
  });

  it("keeps detached HEAD in Automatic without inventing a persisted ref", () => {
    const current = refs({
      branches: [],
      remoteBranches: [],
      remoteDefaultBranches: [],
      worktrees: [
        {
          head: { commit: commits[8] ?? "8".repeat(40) },
          main: true,
          path: "/repo",
        },
      ],
    });
    const resolved = resolveHistoryScope(
      automaticHistoryScope,
      current,
      "/repo",
    );

    expect(resolved.selections).toEqual([]);
    expect(resolved.roots).toEqual([root("head", "HEAD", 8)]);
  });

  it("removes a branch and its upstream only through the ref that was selected", () => {
    const current = {
      _tag: "Custom",
      selections: [local("topic"), tag("v1.0.0")],
    } as const;

    expect(
      resolveHistoryScope(current, refs(), "/repo").removableRefKeys,
    ).toEqual(new Set(current.selections.map(historyRefKey)));
    expect(
      toggleHistoryRef(current, remote("upstream", "topic"), refs(), "/repo"),
    ).toBe(current);
    expect(toggleHistoryRef(current, local("topic"), refs(), "/repo")).toEqual({
      _tag: "Custom",
      selections: [tag("v1.0.0")],
      hiddenBranch: "topic",
    });
  });

  it("shows a branch checked out later without saving it, until it is removed", () => {
    const saved = {
      _tag: "Custom",
      selections: [tag("v1.0.0")],
      hiddenBranch: "topic",
    } as const;
    expect(resolveHistoryScope(saved, refs(), "/repo").selections).toEqual([
      tag("v1.0.0"),
    ]);

    const switched = onBranch("release", 5);
    const resolved = resolveHistoryScope(saved, switched, "/repo");
    expect(resolved.scope).toEqual(saved);
    expect(resolved.selections).toEqual([tag("v1.0.0"), local("release")]);
    expect(resolved.roots).toContainEqual(root("branch", "release", 5));

    const removed = toggleHistoryRef(
      saved,
      local("release"),
      switched,
      "/repo",
    );
    expect(removed).toEqual({ ...saved, hiddenBranch: "release" });
    expect(resolveHistoryScope(removed, switched, "/repo").selections).toEqual([
      tag("v1.0.0"),
    ]);
  });

  it("keeps a detached HEAD in view next to custom filters", () => {
    const detached = refs({
      worktrees: [
        { head: { commit: commits[7] ?? "" }, main: true, path: "/repo" },
      ],
    });
    expect(
      resolveHistoryScope(
        { _tag: "Custom", selections: [tag("v1.0.0")] },
        detached,
        "/repo",
      ).roots,
    ).toEqual([root("head", "HEAD", 7), root("tag", "v1.0.0", 8)]);
  });

  it("adds a revealed ref only while nothing saved covers it", () => {
    const revealed = local("release");
    const resolved = resolveHistoryScope(
      automaticHistoryScope,
      refs(),
      "/repo",
      { revealed },
    );
    expect(resolved.scope).toEqual(automaticHistoryScope);
    expect(resolved.selections).toEqual([
      local("topic"),
      local("main"),
      revealed,
    ]);
    expect(resolved.removableRefKeys).toContain(historyRefKey(revealed));
    expect(
      resolveHistoryScope(
        { _tag: "Custom", selections: [allBranches] },
        refs(),
        "/repo",
        { revealed },
      ).selections,
    ).toEqual([allBranches]);
    expect(
      resolveHistoryScope(automaticHistoryScope, refs(), "/repo", {
        revealed: local("deleted"),
      }).selections,
    ).toEqual([local("topic"), local("main")]);
  });

  it("shows the branch being merged until the merge ends", () => {
    const current = refs({
      remoteBranches: [
        { name: "hotfix", remote: "upstream", target: commits[2] },
      ],
    });
    const merging = (mergedBranch: string | null) =>
      resolveHistoryScope(automaticHistoryScope, current, "/repo", {
        mergedBranch,
      });
    const shown = merging("release");
    expect(shown.selections).toEqual([
      local("topic"),
      local("main"),
      local("release"),
    ]);
    expect(shown.removableRefKeys).not.toContain(
      historyRefKey(local("release")),
    );
    expect(merging("upstream/hotfix").selections).toEqual([
      local("topic"),
      local("main"),
      remote("upstream", "hotfix"),
    ]);
    expect(merging(null).selections).toEqual([local("topic"), local("main")]);
  });

  it.each([
    {
      name: "the only automatic branch",
      scope: automaticHistoryScope,
      current: refs({ remoteDefaultBranches: [] }),
      removable: [],
    },
    {
      name: "one of two automatic branches",
      scope: automaticHistoryScope,
      current: refs(),
      removable: [local("topic"), local("main")],
    },
    {
      name: "a last custom branch that Automatic shows as well",
      scope: { _tag: "Custom", selections: [local("topic")] } as const,
      current: refs(),
      removable: [],
    },
    {
      name: "a last custom branch that Automatic does not show",
      scope: { _tag: "Custom", selections: [local("release")] } as const,
      current: refs(),
      removable: [local("topic"), local("release")],
    },
  ])(
    "offers removal only when it takes the ref out of the graph: $name",
    ({ scope, current, removable }) => {
      const resolved = resolveHistoryScope(scope, current, "/repo");

      expect(resolved.removableRefKeys).toEqual(
        new Set(removable.map(historyRefKey)),
      );
      for (const selection of resolved.selections) {
        const next = toggleHistoryRef(scope, selection, current, "/repo");
        expect(
          resolveHistoryScope(next, current, "/repo").selectedRefKeys.has(
            historyRefKey(selection),
          ),
        ).toBe(!resolved.removableRefKeys.has(historyRefKey(selection)));
      }
    },
  );
});

function refs(overrides: Partial<RepositoryRefs> = {}): RepositoryRefs {
  return {
    branches: [
      {
        name: "topic",
        target: commits[1],
        upstream: upstream("upstream/topic"),
        worktreePath: "/repo",
      },
      {
        name: "main",
        target: commits[3],
        upstream: upstream("upstream/main"),
      },
      {
        name: "release",
        target: commits[5],
        upstream: upstream("upstream/main"),
      },
    ],
    remoteBranches: [
      { name: "topic", remote: "upstream", target: commits[2] },
      { name: "main", remote: "upstream", target: commits[4] },
    ],
    remoteDefaultBranches: [{ name: "main", remote: "upstream" }],
    repositoryId,
    tags: [{ name: "v1.0.0", target: commits[8] }],
    truncated: { branches: false, remoteBranches: false, tags: false },
    worktrees: [
      {
        head: { branch: "topic", commit: commits[1] ?? "1".repeat(40) },
        main: true,
        path: "/repo",
      },
    ],
    ...overrides,
  };
}

function onBranch(branch: string, commit: number) {
  return refs({
    worktrees: [
      {
        head: { branch, commit: commits[commit] ?? "" },
        main: true,
        path: "/repo",
      },
    ],
  });
}

function upstream(name: string) {
  return { ahead: 0, behind: 0, gone: false, name };
}

function local(name: string): RepositoryRefTarget {
  return { _tag: "LocalBranch", name };
}

function remote(remoteName: string, name: string): RepositoryRefTarget {
  return { _tag: "RemoteBranch", name, remote: remoteName };
}

function tag(name: string): RepositoryRefTarget {
  return { _tag: "Tag", name };
}

function root(
  type: "branch" | "head" | "remote-branch" | "tag",
  name: string,
  commit: number,
) {
  return { name, oid: commits[commit], type };
}

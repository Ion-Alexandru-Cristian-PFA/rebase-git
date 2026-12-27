import { describe, expect, it } from "vite-plus/test";
import type {
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { sidebarRows } from "#tests-support/branches-sidebar-rows.ts";
import {
  commitId,
  mainAndTopicWorktrees,
  mainPath,
  repositoryRefs,
  topicPath,
  upstream,
} from "#tests-support/fixtures.ts";
import { everyAction, runAction } from "#web/components/ui/action-menu.tsx";
import type { BranchesSidebarRefRow } from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import {
  type RefActionHandlers,
  refActions,
  selectedRefActions,
} from "#web/features/refs/ref-actions.ts";
import type { RefDeletion } from "#web/features/refs/ref-deletion.ts";

describe("ref actions", () => {
  it("offers no checkout of the current branch and explains why it cannot be deleted", () => {
    expect(reasons("main")).toEqual({
      deleteLocal: "Checked out",
      newBranch: undefined,
      rename: undefined,
    });
    expect(reasons("topic")).toEqual({
      checkout: undefined,
      deleteLocal: undefined,
      newBranch: undefined,
      removeWorktree: undefined,
      rename: "In another worktree",
    });
    expect(reasons("feature")).toEqual({
      checkout: undefined,
      deleteLocal: undefined,
      newBranch: undefined,
      rename: undefined,
    });
  });

  it("offers deleting the local branch, its remote branch, or both", () => {
    expect(reasons("release")).toEqual({
      checkout: undefined,
      delete: undefined,
      deleteLocal: undefined,
      "deleteOn:origin": undefined,
      deleteBoth: undefined,
      newBranch: undefined,
      rename: undefined,
    });
    expect(reasons("origin/release")).toEqual({
      checkout: undefined,
      "deleteOn:origin": undefined,
      newBranch: undefined,
    });
  });

  it("never offers deleting a differently named upstream such as a shared main", () => {
    expect(Object.keys(reasons("tracked"))).toEqual([
      "checkout",
      "newWorktree",
      "showReflog",
      "newBranch",
      "copyName",
      "rename",
      "setUpstream",
      "settle",
      "deleteLocal",
    ]);
  });

  it("pushes or deletes a tag on each remote and offers both only with one remote", () => {
    expect(reasons("v1.0")).toEqual({
      checkout: undefined,
      newBranch: undefined,
      "pushTag:origin": undefined,
      delete: undefined,
      deleteLocal: undefined,
      "deleteOn:origin": undefined,
      deleteBoth: undefined,
    });
    expect(
      Object.keys(
        reasons("v1.0", true, [
          { remote: "origin", provider: "github" },
          { remote: "upstream", provider: "git" },
        ]),
      ),
    ).toEqual([
      "checkout",
      "newBranch",
      "copyName",
      "pushTags",
      "pushTag:origin",
      "pushTag:upstream",
      "delete",
      "deleteLocal",
      "deleteOn:origin",
      "deleteOn:upstream",
    ]);
    expect(reasons("v1.0", true, [])).toMatchObject({
      "pushTag:": "No remotes",
    });
  });

  it("deletes every selected branch locally, on its remote, or both in one request", () => {
    const requested: RefDeletion[] = [];
    const selection = (names: readonly string[]) =>
      everyAction(
        selectedRefActions(
          localTargets(names),
          refs(),
          { activeWorktreePath: mainPath, writable: true },
          {
            ...handlers,
            editing: {
              ...handlers.editing,
              deletion: { request: (deletion) => requested.push(deletion) },
            },
          },
        ),
      );
    const actions = selection(["feature", "release"]);
    for (const id of ["deleteLocal", "deleteOn:origin", "deleteBoth"])
      runAction(actions.find((action) => action.id === id));

    const feature = { local: { name: "feature" } };
    const release = { name: "release", target: commitId };
    expect(requested).toMatchObject([
      { branches: [feature, { local: release }] },
      { branches: [{ remote: { ...release, remote: "origin" } }] },
      {
        branches: [
          feature,
          { local: release, remote: { ...release, remote: "origin" } },
        ],
      },
    ]);
    expect(
      Object.fromEntries(
        selection(["feature", "main"]).map(({ id, reason }) => [id, reason]),
      ),
    ).toEqual({ copyName: undefined, deleteLocal: "Checked out" });
  });

  it("deletes and copies remote branches or tags selected together", () => {
    const requested: RefDeletion[] = [];
    const copied: (readonly string[])[] = [];
    const run = (targets: readonly RepositoryRefTarget[], id: string) =>
      runAction(
        everyAction(
          selectedRefActions(
            targets,
            {
              ...refs(),
              remoteProviders: [{ remote: "origin", provider: "git" }],
            },
            { activeWorktreePath: mainPath, writable: true },
            {
              ...handlers,
              copyNames: (names) => copied.push(names),
              editing: {
                ...handlers.editing,
                deletion: { request: (deletion) => requested.push(deletion) },
              },
            },
          ),
        ).find((action) => action.id === id),
      );
    const remote = ["release", "topic"].map((name) => ({
      _tag: "RemoteBranch" as const,
      name,
      remote: "origin",
    }));
    run(remote, "copyName");
    run(remote, "deleteOn:origin");
    run([{ _tag: "Tag", name: "v1.0" }], "deleteBoth");

    expect(copied).toEqual([["origin/release", "origin/topic"]]);
    expect(requested).toMatchObject([
      {
        branches: [
          { remote: { name: "release" } },
          { remote: { name: "topic" } },
        ],
      },
      {
        kind: "tag",
        tags: [{ name: "v1.0", object: commitId }],
        local: true,
        remote: "origin",
      },
    ]);
  });

  it("settles the active branches of a selection next to Delete and unsettles it once every branch is settled", () => {
    const settled: [readonly string[], boolean][] = [];
    const current = refs();
    const repository = {
      ...current,
      branches: current.branches.map((branch) =>
        branch.name === "release"
          ? { ...branch, settled: "2026-10-01" }
          : branch,
      ),
    };
    const selection = (names: readonly string[]) =>
      selectedRefActions(
        localTargets(names),
        repository,
        { activeWorktreePath: mainPath, writable: true },
        {
          ...handlers,
          settle: (names, next) => settled.push([names, next]),
        },
      );

    const mixed = selection(["feature", "release"]);
    expect(mixed.map(({ id }) => id)).toEqual(["copyName", "settle", "delete"]);
    runAction(mixed[1]);
    runAction(selection(["release"])[1]);
    expect(selection(["release"])[1]?.label).toBe("Move to Local");
    expect(settled).toEqual([
      [["feature"], true],
      [["release"], false],
    ]);
  });

  it("names the commits it pulls and refuses a branch that has diverged elsewhere", () => {
    expect(pullAction("main", { ahead: 1 })).toMatchObject({
      label: "Pull 1 commit",
      enabled: true,
    });
    expect(pullAction("feature", { ahead: 0 })).toMatchObject({
      label: "Pull 1 commit",
      enabled: true,
    });
    expect(pullAction("feature", { ahead: 1 })).toMatchObject({
      label: "Pull 1 commit",
      enabled: false,
      reason: "Diverged",
    });
    expect(pullAction("main", { ahead: 0, behind: 0 })?.label).toBe("Pull");
    expect(pullAction("feature", { ahead: 0, behind: 0 })?.label).toBe(
      "Fetch and fast-forward",
    );
    expect(pullAction("feature", { ahead: 0, gone: true })).toMatchObject({
      enabled: false,
      reason: "Remote branch deleted",
    });
  });

  it("pushes a branch that is not checked out and one without an upstream", () => {
    const origin = ["origin"];
    expect(pushActions({ ahead: 2 }, origin)).toMatchObject([
      { id: "push", label: "Push 2 commits", enabled: true },
    ]);
    expect(pushActions({ ahead: 2, behind: 1 }, origin)).toMatchObject([
      { enabled: false, reason: "Diverged" },
    ]);
    expect(pushActions({ ahead: 0 }, origin)).toEqual([]);
    expect(pushActions(undefined, origin)).toMatchObject([
      { label: "Push to origin", enabled: true },
    ]);
    expect(
      pushActions(undefined, ["origin", "fork"]).map(({ label }) => label),
    ).toEqual(["Push", "To origin", "To fork"]);
    expect(pushActions(undefined, [])).toEqual([]);
  });

  it("says why a checkout has to wait but still switches to another worktree", () => {
    const blocked = (name: string) =>
      reasons(name, true, undefined, "Merge in progress");
    expect(blocked("feature")).toMatchObject({ checkout: "Merge in progress" });
    expect(blocked("topic")).toMatchObject({ checkout: undefined });
  });

  it("switches to the worktree that holds the local branch of a remote one", () => {
    expect(
      actionsFor("origin/topic", false, undefined, "Merge in progress")[0],
    ).toMatchObject({
      id: "checkout",
      label: "Switch",
      enabled: true,
    });
  });

  it("disables every write without repository write access", () => {
    expect(reasons("feature", false)).toEqual({
      checkout: "Read only",
      deleteLocal: "Read only",
      newBranch: "Read only",
      newWorktree: "Read only",
      rename: "Read only",
      setUpstream: "Read only",
      settle: "Read only",
    });
    expect(reasons("release", false)).toMatchObject({ delete: "Read only" });
  });
});

function reasons(...row: Parameters<typeof actionsFor>) {
  return Object.fromEntries(
    actionsFor(...row).map((action) => [action.id, action.reason]),
  );
}

function actionsFor(
  name: string,
  writable = true,
  remoteProviders: RepositoryRefs["remoteProviders"] = [
    { remote: "origin", provider: "git" },
  ],
  checkoutBlocked?: string,
) {
  const repository = { ...refs(), remoteProviders };
  const row = sidebarRows(
    repository,
    mainPath,
    new Set(["branches", "remote:origin", "tags"]),
    "",
  ).find(
    (candidate): candidate is BranchesSidebarRefRow =>
      candidate.kind === "ref" &&
      (candidate.target._tag === "RemoteBranch"
        ? `${candidate.target.remote}/${candidate.name}`
        : candidate.name) === name,
  );
  if (row === undefined) throw new Error(`Missing row ${name}`);
  return everyAction(
    refActions(
      row,
      repository,
      { activeWorktreePath: mainPath, writable, checkoutBlocked },
      handlers,
    ),
  );
}

function localTargets(
  names: readonly string[],
): readonly RepositoryRefTarget[] {
  return names.map((name) => ({ _tag: "LocalBranch", name }));
}

function pullAction(
  name: string,
  {
    ahead,
    behind = 1,
    gone = false,
  }: {
    readonly ahead: number;
    readonly behind?: number;
    readonly gone?: boolean;
  },
) {
  const tracked = upstream(`origin/${name}`, { ahead, behind, gone });
  const repository = repositoryRefs({
    branches: [
      {
        name,
        target: commitId,
        upstream: tracked,
        ...(name === "main" ? { worktreePath: mainPath } : {}),
      },
    ],
    worktrees: mainAndTopicWorktrees(),
  });
  return refActions(
    {
      id: name,
      name,
      target: { _tag: "LocalBranch", name },
      upstream: tracked,
    },
    repository,
    {
      activeWorktreePath: mainPath,
      writable: true,
      checkoutBlocked: undefined,
    },
    { ...handlers, pull: { pulling: false, run: () => undefined } },
  ).find((action) => action.id === "pull");
}

function pushActions(
  tracking: { readonly ahead: number; readonly behind?: number } | undefined,
  remotes: readonly string[],
) {
  const branch = {
    name: "feature",
    target: commitId,
    ...(tracking === undefined
      ? {}
      : { upstream: upstream("origin/feature", tracking) }),
  };
  return everyAction(
    refActions(
      {
        id: "feature",
        name: "feature",
        target: { _tag: "LocalBranch", name: "feature" },
      },
      repositoryRefs({
        branches: [branch],
        remoteProviders: remotes.map((remote) => ({ remote, provider: "git" })),
        worktrees: mainAndTopicWorktrees(),
      }),
      {
        activeWorktreePath: mainPath,
        writable: true,
        checkoutBlocked: undefined,
      },
      { ...handlers, push: { pushing: false, run: () => undefined } },
    ),
  ).filter(({ id }) => id.startsWith("push"));
}

const handlers: RefActionHandlers = {
  toggleHistory: () => undefined,
  checkout: () => undefined,
  compare: () => undefined,
  merge: () => undefined,
  rebase: () => undefined,
  reset: () => undefined,
  showReflog: () => undefined,
  pullRequests: () => [],
  settle: () => undefined,
  copyNames: () => undefined,
  worktrees: {
    open: () => undefined,
    ask: () => undefined,
    remove: () => undefined,
    unlock: () => undefined,
  },
  pull: undefined,
  push: undefined,
  pushTags: { pushing: false, run: () => undefined },
  editing: {
    draft: () => undefined,
    startRename: () => undefined,
    startUpstream: () => undefined,
    deletion: { request: () => undefined },
  },
};

function refs() {
  return repositoryRefs({
    branches: [
      { name: "main", target: commitId, worktreePath: mainPath },
      { name: "feature", target: commitId },
      { name: "topic", target: commitId, worktreePath: topicPath },
      {
        name: "tracked",
        target: commitId,
        upstream: upstream("origin/release"),
      },
      {
        name: "release",
        target: commitId,
        upstream: upstream("origin/release"),
      },
    ],
    remoteBranches: [
      { name: "release", remote: "origin", target: commitId },
      { name: "topic", remote: "origin", target: commitId },
    ],
    tags: [{ name: "v1.0", target: commitId }],
    worktrees: mainAndTopicWorktrees(),
  });
}

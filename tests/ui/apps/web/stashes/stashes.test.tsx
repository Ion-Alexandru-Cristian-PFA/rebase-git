import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  changesFailed,
  type RepositoryChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type ApplyStash,
  RepositoryStashesApi,
  type SaveStash,
  type StashContents,
  type StashRejected,
  type StashTarget,
} from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { BranchesSidebarFixture } from "#tests-support/branches-sidebar-fixture.tsx";
import {
  fakeRequests,
  idleOperation,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  mainPath,
  repositoryChanges,
  repositoryId,
  repositoryOperation,
  repositoryRefs,
  repositoryScope,
  repositoryStash,
  worktree,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { StashPanel } from "#web/features/stashes/stash-panel.tsx";
import { useStashes } from "#web/features/stashes/stashes.ts";
import { WorkingChanges } from "#web/features/working-changes/working-changes.tsx";
import { PanelFeatureContext } from "#web/features/workspace-panel/api.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const limits = repositoryStash({
  oid: "1".repeat(40),
  name: "Try larger limits",
  staged: true,
});
const reflog = repositoryStash({
  oid: "2".repeat(40),
  name: "Reflog copy",
  branch: "topic",
});

const savedOid = "3".repeat(40);

const stashTab = (dispatch: () => void) => (
  <PanelFeatureContext
    value={{
      scope: {
        environmentId: "local",
        repositoryId,
        logicalRepositoryId: repositoryId,
        worktreePath: mainPath,
      },
      environment: { environmentId: "local", connected: true, writable: true },
      active: true,
      current: true,
      input: { _tag: "Stash", oid: limits.oid },
      expanded: false,
      showFile: () => undefined,
      dispatch,
    }}
  >
    <StashPanel />
  </PanelFeatureContext>
);

function StashCount() {
  return <p>Stashes here: {useStashes().length}</p>;
}

describe("stashes", () => {
  beforeEach(() => localStorage.clear());

  it("restores or drops the open stash from its tab and closes the tab once it is gone", async () => {
    const dispatch = vi.fn();
    const { screen, applied, restored } = await renderStashes(
      stashTab(dispatch),
    );
    const stash = screen.getByRole("region", { name: "Stash" });
    await stash.getByRole("button", { name: "Apply" }).click();
    await screen.getByRole("menuitem", { name: "Restore as unstaged" }).click();
    await expect
      .poll(() => applied)
      .toEqual([expect.objectContaining({ restoreIndex: false, drop: false })]);
    await expect
      .poll(() => dispatch)
      .toHaveBeenCalledExactlyOnceWith({ type: "open", kind: "changes" });

    await stash.getByRole("button", { name: "Drop" }).click();
    await expect
      .poll(() => dispatch)
      .toHaveBeenCalledWith({ type: "close", tab: "stash" });
    await expect
      .element(screen.getByText("Dropped Try larger limits"))
      .toBeVisible();

    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => restored).toEqual(["On main: dropped"]);
  });

  it("opens the history a stashed file had where it was committed", async () => {
    const dispatch = vi.fn();
    const file = { lines: null, lfs: false, untracked: false };
    const { screen } = await renderStashes(
      stashTab(dispatch),
      [],
      [
        { ...file, path: "new.ts", previousPath: "old.ts", status: "R" },
        { ...file, path: "added.ts", previousPath: null, status: "A" },
      ],
    );
    await screen.getByRole("button", { name: "new.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "File history" }).click();
    expect(dispatch).toHaveBeenCalledWith({
      type: "open",
      kind: "history",
      input: { _tag: "FileHistory", path: "old.ts", from: "4".repeat(40) },
    });

    await expect
      .element(screen.getByRole("region", { name: "Diff of added.ts" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "added.ts actions" }))
      .not.toBeInTheDocument();
  });

  it("keeps the stash tab of a project open while another project is shown", async () => {
    const dispatch = vi.fn();
    const requests = fakeRequests(
      idleOperation,
      respond(RepositoryRefsApi.read, async () => repositoryRefs()),
      respond(RepositoryStashesApi.list, async (scope) => ({
        stashes: scope.repositoryId === repositoryId ? [limits] : [],
        truncated: false,
      })),
      respond(RepositoryStashesApi.contents, async () => ({
        base: "4".repeat(40),
        untracked: null,
        files: [],
        truncated: false,
      })),
    );
    const shown = (current: string) => (
      <RepositoryScopeProvider
        scope={repositoryScope({ repositoryId: current })}
      >
        {stashTab(dispatch)}
        <StashCount />
      </RepositoryScopeProvider>
    );
    const screen = await render(shown(repositoryId), {
      environment: { requests },
    });
    const stash = screen.getByRole("region", { name: "Stash" });
    await expect.element(stash).toBeVisible();

    await screen.rerender(shown("00000000-0000-4000-8000-000000000002"));

    await expect.element(screen.getByText("Stashes here: 0")).toBeVisible();
    await expect.element(stash).toBeVisible();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("applies with the staged state and drops from the sidebar", async () => {
    const { screen, applied, dropped, opened } = await renderStashes();
    await screen.getByRole("treeitem", { name: /^Stashes/ }).click();
    const row = screen.getByRole("treeitem", { name: /Try larger limits/ });

    await row.click();
    expect(opened).toHaveBeenCalledWith(limits.oid);
    await row.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Apply" }).click();
    await screen.getByRole("menuitem", { name: "Restore staging" }).click();
    await vi.waitFor(() =>
      expect(applied).toEqual([
        expect.objectContaining({
          oid: limits.oid,
          restoreIndex: true,
          drop: false,
        }),
      ]),
    );

    await row.click({ button: "right" });
    await screen.getByRole("menuitem", { name: /^Drop/ }).click();
    await vi.waitFor(() =>
      expect(dropped).toEqual([expect.objectContaining({ oid: limits.oid })]),
    );
    await expect.element(row).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("tree", { name: "Branches" }))
      .toHaveFocus();
  });

  it("puts back several dropped stashes, the latest first", async () => {
    const { screen } = await renderStashes();
    await screen.getByRole("treeitem", { name: /^Stashes/ }).click();
    const undo = screen.getByRole("button", { name: "Undo" });
    for (const { name } of [limits, reflog]) {
      const row = screen.getByRole("treeitem", { name: new RegExp(name) });
      await row.click({ button: "right" });
      await screen.getByRole("menuitem", { name: /^Drop/ }).click();
      await expect.element(row).not.toBeInTheDocument();
      await expect.element(screen.getByText(`Dropped ${name}`)).toBeVisible();
    }

    for (const { name } of [reflog, limits]) {
      await expect.element(screen.getByText(`Dropped ${name}`)).toBeVisible();
      await undo.click();
      await expect
        .element(screen.getByRole("treeitem", { name: new RegExp(name) }))
        .toBeVisible();
    }
  });

  it("drops one stash while Delete is held", async () => {
    const { screen, dropped } = await renderStashes();
    await screen.getByRole("treeitem", { name: /^Stashes/ }).click();
    const row = screen.getByRole("treeitem", { name: /Try larger limits/ });
    await row.click();
    await userEvent.keyboard("{Delete}");
    await expect.element(row).not.toBeInTheDocument();
    const next = screen.getByRole("treeitem", { name: /Reflog copy/ });
    await expect.element(next).toHaveAttribute("aria-selected", "true");
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Delete",
        repeat: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect.element(next).toBeVisible();
    expect(dropped).toHaveLength(1);
  });

  it("puts back a stash dropped from its tab after one dropped from the sidebar", async () => {
    const { screen } = await renderStashes(stashTab(vi.fn()));
    await screen
      .getByRole("region", { name: "Stash" })
      .getByRole("button", { name: "Drop" })
      .click();
    await expect
      .element(screen.getByText("Dropped Try larger limits"))
      .toBeVisible();
    await screen.getByRole("treeitem", { name: /^Stashes/ }).click();
    await screen
      .getByRole("treeitem", { name: /Reflog copy/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: /^Drop/ }).click();
    await expect.element(screen.getByText("Dropped Reflog copy")).toBeVisible();

    const undo = screen.getByRole("button", { name: "Undo" });
    await undo.click();
    await expect
      .element(screen.getByText("Dropped Try larger limits"))
      .toBeVisible();
    await undo.click();
    await expect
      .element(screen.getByRole("treeitem", { name: /Try larger limits/ }))
      .toBeVisible();
  });

  it("stashes the files selected in Changes into a stash or a new named one", async () => {
    const { screen, saved, changeOutside, rejectSave } = await renderStashes();
    await screen
      .getByRole("button", { name: "Unstaged a.ts", exact: true })
      .click();
    await screen
      .getByRole("button", { name: "Unstaged b.ts", exact: true })
      .click({ modifiers: ["Control"] });

    await screen
      .getByRole("button", { name: "Unstaged b.ts", exact: true })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Stash" }).click();
    const into = screen.getByRole("menuitem");
    await expect
      .poll(() => into.elements().map((item) => item.textContent))
      .toEqual(
        expect.arrayContaining([
          "New stash…",
          "Add to Try larger limits",
          "Add to Reflog copy",
        ]),
      );
    await screen.getByRole("menuitem", { name: "Add to Reflog copy" }).click();
    await vi.waitFor(() =>
      expect(saved).toEqual([
        {
          repositoryId,
          worktreePath: mainPath,
          revision: "r1",
          section: "unstaged",
          paths: ["a.ts", "b.ts"],
          into: reflog.oid,
        },
      ]),
    );

    await screen.getByRole("button", { name: "Dismiss notification" }).click();
    const first = screen.getByRole("button", {
      name: "Unstaged a.ts",
      exact: true,
    });
    await first.click();
    await first.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Stash" }).click();
    await screen.getByRole("menuitem", { name: "New stash…" }).click();
    const name = screen.getByRole("textbox", { name: "Stash name" });
    await expect.element(name).toHaveValue("WIP on main");
    await expect.element(name).toHaveFocus();
    changeOutside();
    await userEvent.keyboard("Split reads");
    screen.getByRole("tree", { name: "Branches" }).element().focus();
    await expect.element(name).toHaveValue("Split reads");
    await name.click();
    await userEvent.keyboard("{Enter}");
    const problem = screen.getByRole("alert");
    await expect.element(problem).toBeVisible();
    await expect.element(name).toHaveFocus();
    rejectSave({ _tag: "StashRejected", reason: "DoesNotFit" });
    await userEvent.keyboard("{Enter}");
    await expect
      .element(problem)
      .toMatchTextContent(/The unstaged edits in a\.ts change lines/);
    rejectSave(undefined);
    await screen.getByRole("button", { name: "Stash", exact: true }).click();
    await expect.element(name).not.toBeInTheDocument();
    expect(saved.at(-1)).toEqual(
      expect.objectContaining({
        revision: "r2",
        paths: ["a.ts"],
        into: null,
        name: "Split reads",
      }),
    );
    const stashed = screen.getByRole("treeitem", { name: /Split reads/ });
    await expect.element(stashed).toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByRole("tree", { name: "Branches" }))
      .not.toHaveFocus();
  });

  it.each([
    { name: "another branch", moved: { checkout: "refs/heads/topic" } },
    { name: "another commit", moved: { head: "c".repeat(40) } },
  ])(
    "drops the stash being named when the worktree moves to $name",
    async ({ moved }) => {
      const { screen, saved, moveOutside } = await renderStashes();
      await screen
        .getByRole("button", { name: "Unstaged a.ts", exact: true })
        .click({ button: "right" });
      await screen.getByRole("menuitem", { name: "Stash" }).click();
      await screen.getByRole("menuitem", { name: "New stash…" }).click();
      const name = screen.getByRole("textbox", { name: "Stash name" });
      await expect.element(name).toHaveFocus();

      moveOutside(moved);

      await expect.element(name).not.toBeInTheDocument();
      await expect
        .element(
          screen.getByRole("button", { name: "Unstaged a.ts", exact: true }),
        )
        .toHaveFocus();
      expect(saved).toEqual([]);
    },
  );

  it("applies a stash once while the server is still applying it", async () => {
    const { screen, applied, holdApply } = await renderStashes();
    const release = holdApply();
    await screen.getByRole("treeitem", { name: /^Stashes/ }).click();
    const row = screen.getByRole("treeitem", { name: /Reflog copy/ });
    await row.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Pop" }).click();
    await expect.element(screen.getByText("Applying the stash")).toBeVisible();

    await row.click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Pop" }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    release();

    await expect
      .element(screen.getByText("Popped Reflog copy to main"))
      .toBeVisible();
    expect(applied).toEqual([expect.objectContaining({ onlyOn: "main" })]);
  });

  it("explains why a stash can't be applied while files have conflicts", async () => {
    const { screen } = await renderStashes(undefined, ["a.ts"]);
    await screen.getByRole("treeitem", { name: /^Stashes/ }).click();

    await screen
      .getByRole("treeitem", { name: /Reflog copy/ })
      .click({ button: "right" });

    await expect
      .element(
        screen.getByRole("menuitem", { name: /^Pop.*Resolve conflicts first/ }),
      )
      .toHaveAttribute("aria-disabled", "true");
  });

  it("says in its panel why a stash can't be applied, and still lets it be dropped", async () => {
    const { screen } = await renderStashes(stashTab(vi.fn()), ["a.ts"]);
    const stash = screen.getByRole("region", { name: "Stash" });
    const apply = stash.getByRole("button", { name: "Apply" });

    await expect.element(apply).toHaveAttribute("aria-disabled", "true");
    await expect
      .element(apply)
      .toHaveAccessibleDescription("Resolve conflicts first");
    await expect
      .element(stash.getByRole("button", { name: "Drop" }))
      .toBeEnabled();
  });
});

async function renderStashes(
  panel?: ReactNode,
  unresolvedPaths: string[] = [],
  files: StashContents["files"] = [],
) {
  const applied: ApplyStash[] = [];
  const dropped: StashTarget[] = [];
  const restored: string[] = [];
  const saved: SaveStash[] = [];
  const opened = vi.fn<(oid: string) => void>();
  let revision = "r1";
  let checkedOut: Partial<Pick<RepositoryChanges, "head" | "checkout">> = {};
  const { queryClient, publish } = testChanges();
  let saveRejection: StashRejected | undefined;
  let applying = Promise.resolve();
  const requests = fakeRequests(
    respond(RepositoryOperationsApi.read, async () =>
      repositoryOperation({ unresolvedPaths }),
    ),
    respond(RepositoryRefsApi.read, async () =>
      repositoryRefs({
        branches: [{ name: "main", worktreePath: mainPath }],
        worktrees: [worktree(mainPath, "main")],
      }),
    ),
    respond(RepositoryStashesApi.list, async () => ({
      stashes: [
        ...saved.flatMap(({ into, name }) =>
          into === null
            ? [repositoryStash({ oid: savedOid, name: name ?? "WIP" })]
            : [],
        ),
        limits,
        reflog,
      ].filter((stash) => !dropped.some(({ oid }) => oid === stash.oid)),
      truncated: false,
    })),
    respond(RepositoryStashesApi.apply, async (command) => {
      applied.push(command);
      await applying;
      return { conflicts: 0 };
    }),
    respond(RepositoryStashesApi.drop, async (command) => {
      dropped.push(command);
      return { subject: "On main: dropped" };
    }),
    respond(RepositoryStashesApi.restore, async ({ oid, subject }) => {
      restored.push(subject);
      dropped.splice(
        dropped.findIndex((stash) => stash.oid === oid),
        1,
      );
      return {};
    }),
    respond(RepositoryStashesApi.contents, async () => ({
      base: "4".repeat(40),
      files,
      truncated: false,
      untracked: null,
    })),
    respond(RepositoryStashesApi.save, async (command) => {
      if (command.revision !== revision)
        throw rejected(changesFailed("Stale", "The repository changed."));
      if (saveRejection !== undefined) throw rejected(saveRejection);
      saved.push(command);
      return { oid: savedOid };
    }),
    respond(RepositoryChangesApi.read, async () =>
      repositoryChanges({
        ...checkedOut,
        revision,
        unstaged: [changedFile("a.ts"), changedFile("b.ts")],
      }),
    ),
    respond(RepositoryChangesApi.diff, async (command) =>
      changeDiff(command.path),
    ),
  );
  const screen = await render(
    <RepositoryScopeProvider
      scope={repositoryScope({ repositoryId, worktreePath: mainPath })}
    >
      <div style={{ display: "flex", height: 640 }}>
        <div style={{ width: 320 }}>
          <BranchesSidebarFixture onOpenStash={opened} />
        </div>
        <div style={{ width: 960 }}>
          {panel ?? (
            <WorkingChanges
              target={{
                repositoryId,
                worktreePath: mainPath,
                draftKey: "stashes",
                active: true,
                current: true,
              }}
              writable
            />
          )}
        </div>
      </div>
    </RepositoryScopeProvider>,
    { environment: { requests }, queryClient },
  );
  return {
    screen,
    applied,
    dropped,
    restored,
    saved,
    opened,
    changeOutside: () => {
      revision = "r2";
    },
    moveOutside: (moved: typeof checkedOut) => {
      revision = "moved";
      checkedOut = moved;
      publish([repositoryId], "Index");
    },
    rejectSave: (rejection: StashRejected | undefined) => {
      saveRejection = rejection;
    },
    holdApply: () => {
      const held = Promise.withResolvers<void>();
      applying = held.promise;
      return held.resolve;
    },
  };
}

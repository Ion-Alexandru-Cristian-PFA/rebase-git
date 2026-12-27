import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { BranchSettlingApi } from "#contracts/branch-settling/branch-settling.contract.ts";
import type {
  EnvironmentRoute,
  RouteFailure,
  RouteInput,
  RouteSuccess,
} from "#contracts/environment-connection/environment-route.contract.ts";
import { RepositoryPushApi } from "#contracts/repository-push/repository-push.contract.ts";
import {
  type BranchDeletion,
  RepositoryBranchesApi,
  type RepositoryBranchesDeleted,
  type UnmergedBranch,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryTagsApi } from "#contracts/repository-refs/repository-tags.contract.ts";
import { RepositoryStashesApi } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { BranchesSidebarFixture } from "#tests-support/branches-sidebar-fixture.tsx";
import {
  fakeRequests,
  idleOperation,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  branchSettings,
  commitId,
  mainAndTopicWorktrees,
  mainPath,
  repositoryId,
  repositoryRefs,
  repositoryScope,
  topicPath,
  upstream,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import {
  noCompareActions,
  noMergeActions,
  noRebaseActions,
  noResetActions,
} from "#tests-support/workspace-actions.ts";
import { CommitActionMenu } from "#web/features/commit-graph/commit-actions.tsx";
import {
  CommitRefPill,
  GraphRefAppearance,
} from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import { createRefMenu } from "#web/features/refs/ref-actions.ts";
import { revisionName } from "#web/features/refs/repository-refs.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const main = commitId;
const spike = "b".repeat(40);
const annotated = "c".repeat(40);
const scope = { repositoryId, worktreePath: mainPath };

type RefRoute =
  | keyof typeof RepositoryBranchesApi
  | keyof typeof RepositoryRefsApi
  | "createTag"
  | "deleteTag"
  | "setUpstream"
  | "pushTags"
  | "settle";

interface BranchRename {
  readonly name: string;
  readonly newName: string;
}

describe("ref editing", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("rebase:branches-view:v1", JSON.stringify("linear"));
  });

  it("creates a branch at a commit and switches to it", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike);
    await screen
      .getByRole("button", { name: `Commit ${spike.slice(0, 8)}` })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: "Branch…" }).click();
    const name = screen.getByRole("textbox", { name: "Name" });
    await expect.element(name).toHaveFocus();

    await userEvent.keyboard("feature/spike{Enter}");
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Branch already exists");
    expect(environment.requested).not.toHaveBeenCalled();

    await name.fill("feature/next");
    await userEvent.keyboard("{Enter}");
    await expect.element(name).not.toBeInTheDocument();
    expect(environment.requested).toHaveBeenCalledWith("create", {
      ...scope,
      name: "feature/next",
      startPoint: spike,
      inWorktree: false,
    });
    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("checkout", {
        ...scope,
        target: { _tag: "LocalBranch", name: "feature/next" },
      });
    await expect
      .element(
        screen.getByRole("treeitem", { name: "feature/next, current branch" }),
      )
      .toBeVisible();
  });

  it("creates a branch without switching to it from another base", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike);
    await screen
      .getByRole("button", { name: `Commit ${spike.slice(0, 8)}` })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: "Branch…" }).click();
    const name = screen.getByRole("textbox", { name: "Name" });
    await name.fill("feature/my next");
    await expect.element(name).toHaveValue("feature/my-next");
    const base = screen.getByRole("combobox", { name: "Base branch" });
    await expect.element(base).toHaveValue(spike.slice(0, 8));
    await base.fill("mai");
    await expect
      .element(screen.getByRole("button", { name: "Create branch" }))
      .toBeDisabled();
    await screen
      .getByRole("dialog")
      .getByRole("option", { name: "main", exact: true })
      .click();
    await expect.element(base).toHaveValue("main");
    await screen
      .getByRole("checkbox", { name: "Switch after creating" })
      .click();

    await screen.getByRole("button", { name: "Create branch" }).click();

    await expect
      .element(
        screen.getByRole("treeitem", { name: "feature/my-next, never pushed" }),
      )
      .toBeVisible();
    expect(environment.requested).toHaveBeenCalledExactlyOnceWith("create", {
      ...scope,
      name: "feature/my-next",
      startPoint: main,
      inWorktree: false,
    });
  });

  it("leaves Enter and Escape to an input method that is still composing", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike);
    await screen
      .getByRole("button", { name: `Commit ${spike.slice(0, 8)}` })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: "Branch…" }).click();
    const field = screen.getByRole("textbox", { name: "Name" });
    await field.fill("feature/next");

    field
      .element()
      .dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
    for (const key of ["Enter", "Escape"])
      field.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          isComposing: true,
        }),
      );

    await expect.element(field).toHaveValue("feature/next");
    expect(environment.requested).not.toHaveBeenCalled();
  });

  it("keeps the name field free of errors while the created branch shows up", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike);
    await screen
      .getByRole("button", { name: `Commit ${spike.slice(0, 8)}` })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: "Branch…" }).click();
    const name = screen.getByRole("textbox", { name: "Name" });

    await name.fill("feature/next");
    const reread = environment.holdStashesRead();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(
        screen.getByRole("treeitem", {
          name: "feature/next",
          includeHidden: true,
        }),
      )
      .toBeVisible();
    await expect.element(name).toBeInTheDocument();
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();

    reread.resolve();
    await expect.element(name).not.toBeInTheDocument();
  });

  it("renames the active branch with F2 and cancels with Escape", async () => {
    const environment = await refsEnvironment();
    const renamed = vi.fn();
    const screen = await renderBranches(environment, undefined, renamed);
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "feature/spike" }).click();

    await userEvent.keyboard("{F2}");
    const name = screen.getByRole("textbox", {
      name: "Rename feature/spike",
    });
    await expect.element(name).toHaveFocus();
    const tags = tree.getByRole("treeitem", { name: /^Tags/ });
    const docked = () => tags.element().getBoundingClientRect().top;
    const shown = docked();
    await name.fill("main");
    await expect
      .element(screen.getByText("Branch already exists"))
      .toBeVisible();
    await expect.poll(docked).toBe(shown);
    await userEvent.keyboard("{Escape}");
    await expect.element(name).not.toBeInTheDocument();
    await expect.element(tree).toHaveFocus();
    await expect.poll(docked).toBe(shown);
    await userEvent.keyboard("{F2}");
    await expect.element(name).toHaveFocus();
    await expect.poll(docked).toBe(shown);
    await userEvent.keyboard("{Escape}");
    await expect.element(tree).toHaveFocus();

    environment.rejectNext("rename", {
      _tag: "BranchMoved",
      name: "feature/spike",
    });
    await userEvent.keyboard("{F2}");
    await userEvent.keyboard("{Control>}a{/Control}spike/refs{Enter}");
    await expect
      .element(screen.getByText("Couldn't rename the branch"))
      .toBeVisible();
    await expect
      .element(screen.getByText("feature/spike changed since it was shown."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "Rename feature/spike" }))
      .toHaveValue("spike/refs");
    expect(renamed).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    await expect
      .element(tree.getByRole("treeitem", { name: "spike/refs" }))
      .toBeVisible();
    await expect
      .element(tree.getByRole("treeitem", { name: "feature/spike" }))
      .not.toBeInTheDocument();
    await expect.element(tree).toHaveFocus();
    expect(environment.requested).toHaveBeenLastCalledWith("rename", {
      ...scope,
      expectedTarget: spike,
      name: "feature/spike",
      newName: "spike/refs",
    });
    expect(renamed).toHaveBeenCalledExactlyOnceWith({
      name: "feature/spike",
      newName: "spike/refs",
    });
  });

  it("deletes a merged branch at once and restores it with Undo", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    await screen.getByRole("treeitem", { name: "feature/merged" }).click();

    await userEvent.keyboard("{Delete}");
    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("delete", {
        ...scope,
        branches: [{ local: { name: "feature/merged", target: main } }],
        force: true,
      });
    const merged = screen.getByRole("treeitem", { name: "feature/merged" });
    await expect.element(merged).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(merged).toBeVisible();
    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("restore", {
        ...scope,
        branches: [
          { name: "feature/merged", target: main, entries: [rebaseSetting] },
        ],
      });
    expect(environment.requested).not.toHaveBeenCalledWith(
      "checkout",
      expect.anything(),
    );
  });

  it("restores branches deleted one after the other, the latest first, by button or key", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    const merged = tree.getByRole("treeitem", { name: "feature/merged" });
    const spike = tree.getByRole("treeitem", { name: "feature/spike" });
    for (const branch of [merged, spike]) {
      await branch.click();
      await userEvent.keyboard("{Delete}");
      await expect.element(branch).not.toBeInTheDocument();
    }
    await expect
      .element(screen.getByText("Deleted feature/spike"))
      .toBeVisible();
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect.element(spike).toBeVisible();
    await expect
      .element(screen.getByText("Deleted feature/merged"))
      .toBeVisible();
    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(merged).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Undo" }))
      .not.toBeInTheDocument();
  });

  it("stays among the branches after the last one of a folder is deleted", async () => {
    const environment = await refsEnvironment();
    environment.createElsewhere("zed/only");
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    const only = tree.getByRole("treeitem", { name: "zed/only" });
    await only.click();
    await userEvent.keyboard("{Delete}");
    await expect.element(only).not.toBeInTheDocument();
    await expect.element(tree).toHaveFocus();
    await expect
      .poll(() =>
        document
          .getElementById(
            tree.element().getAttribute("aria-activedescendant") ?? "",
          )
          ?.getAttribute("aria-label"),
      )
      .toMatch(/^feature\/wip/);
  });

  it("still offers an older deletion after a name of the latest one was taken", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    const merged = tree.getByRole("treeitem", { name: "feature/merged" });
    const spike = tree.getByRole("treeitem", { name: "feature/spike" });
    const done = tree.getByRole("treeitem", { name: "feature/done" });
    await merged.click();
    await userEvent.keyboard("{Delete}");
    await expect.element(merged).not.toBeInTheDocument();
    await spike.click();
    await done.click({ modifiers: ["ControlOrMeta"] });
    await userEvent.keyboard("{Delete}");
    await expect.element(screen.getByText("Deleted 2 branches")).toBeVisible();
    environment.createElsewhere("feature/spike");
    await screen.getByRole("button", { name: "Undo" }).click();

    await expect.element(done).toBeVisible();
    await expect
      .element(screen.getByText("feature/spike already exists."))
      .toBeVisible();
    await expect
      .element(screen.getByText("Deleted feature/merged"))
      .toBeVisible();
    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(merged).toBeVisible();
  });

  it("keeps Undo for the local-only branches deleted together with a published one", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    const done = tree.getByRole("treeitem", { name: "feature/done" });
    await tree.getByRole("treeitem", { name: "feature/merged" }).click();
    await done.click({ modifiers: ["ControlOrMeta"] });
    await done.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect
      .element(screen.getByRole("menuitem", { name: "On origin (1)…" }))
      .toBeVisible();
    await screen.getByRole("menuitem", { name: "Both…" }).click();
    await screen
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect
      .element(screen.getByText("Deleted feature/merged"))
      .toBeVisible();
    await expect.element(done).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(done).toBeVisible();
  });

  it("changes and removes the upstream of a branch, and says when a renamed branch still follows its old name", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree
      .getByRole("treeitem", { name: "feature/spike" })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Set upstream…" }).click();
    const field = screen.getByRole("combobox", {
      name: "Upstream of feature/spike",
    });
    await expect.element(field).toHaveFocus();
    await userEvent.keyboard("origin/none{Enter}");
    await expect
      .element(screen.getByText("origin/none is not a remote branch."))
      .toBeVisible();
    await field.fill("origin/feature/m");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect
      .poll(() => environment.requested)
      .toHaveBeenLastCalledWith("setUpstream", {
        ...scope,
        name: "feature/spike",
        upstream: { name: "feature/merged", remote: "origin" },
      });
    await expect.element(field).not.toBeInTheDocument();
    await expect.element(tree).toHaveFocus();
    await expect
      .element(
        tree.getByRole("treeitem", {
          name: "feature/spike, follows origin/feature/merged",
        }),
      )
      .toBeVisible();

    await tree.getByRole("treeitem", { name: /^feature\/merged/ }).click();
    await userEvent.keyboard("{F2}");
    await userEvent.keyboard("{Control>}a{/Control}feature/kept{Enter}");
    await expect
      .element(
        screen.getByText("feature/kept still follows origin/feature/merged"),
      )
      .toBeVisible();
    await screen.getByRole("button", { name: "Remove upstream" }).click();
    await expect
      .poll(() => environment.requested)
      .toHaveBeenLastCalledWith("setUpstream", {
        ...scope,
        name: "feature/kept",
        upstream: null,
      });
  });

  it("deletes the selected branches in one request, without asking, and restores all with Undo unselected", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "feature/merged" }).click();
    await tree
      .getByRole("treeitem", { name: "feature/wip" })
      .click({ modifiers: ["Shift"] });
    await tree
      .getByRole("treeitem", { name: "feature/done" })
      .click({ modifiers: ["ControlOrMeta"] });

    await userEvent.keyboard("{Delete}");
    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("delete", {
        ...scope,
        branches: [
          { local: { name: "feature/merged", target: main } },
          { local: { name: "feature/spike", target: spike } },
          { local: { name: "feature/wip", target: spike } },
        ],
        force: true,
      });
    await expect
      .element(tree.getByRole("treeitem", { name: "feature/wip" }))
      .not.toBeInTheDocument();

    await expect.element(screen.getByText("Deleted 3 branches")).toBeVisible();
    await screen.getByRole("button", { name: "Undo" }).click();
    for (const name of ["feature/merged", "feature/spike", "feature/wip"])
      await expect.element(tree.getByRole("treeitem", { name })).toBeVisible();
    await expect
      .element(tree.getByRole("treeitem", { name: "feature/wip" }))
      .toHaveAttribute("aria-selected", "false");
  });

  it("settles the selected branches into the Settled section and unsettles one from there", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "feature/done" }).click();
    const spike = tree.getByRole("treeitem", { name: "feature/spike" });
    await spike.click({ modifiers: ["ControlOrMeta"] });

    await spike.click({ button: "right" });
    await screen.getByRole("menuitem", { name: /^Move to Settled/ }).click();
    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("settle", {
        ...scope,
        names: ["feature/done", "feature/spike"],
        settled: true,
      });
    const settled = tree.getByRole("treeitem", { name: /^Settled \(\d+\)$/ });
    await expect.element(settled).toHaveTextContent("Settled2");
    await expect.element(spike).not.toBeInTheDocument();
    await expect.element(tree).toHaveFocus();
    await expect
      .element(screen.getByText("Moved 2 branches to Settled"))
      .toBeVisible();
    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(spike).toBeVisible();
    await expect.element(settled).not.toBeInTheDocument();

    await tree.getByRole("treeitem", { name: "feature/done" }).click();
    await spike.click({ modifiers: ["ControlOrMeta"] });
    await spike.click({ button: "right" });
    await screen.getByRole("menuitem", { name: /^Move to Settled/ }).click();
    await settled.click();
    await spike.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Move to Local" }).click();
    await expect.element(settled).toHaveTextContent("Settled");
    expect(environment.requested).toHaveBeenLastCalledWith("settle", {
      ...scope,
      names: ["feature/spike"],
      settled: false,
    });

    await screen.getByRole("button", { name: "Tree view" }).click();
    await tree.getByRole("treeitem", { name: "feature/done" }).click();
    await userEvent.keyboard("{F2}");
    await userEvent.keyboard("{Control>}a{/Control}archive/done{Enter}");
    const renamed = tree.getByRole("treeitem", { name: "archive/done" });
    await expect.element(renamed).toBeVisible();
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", renamed.element().id);
    await expect.element(settled).toHaveTextContent("Settled");
  });

  it("confirms before deleting a branch locally and on its remote", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    await screen
      .getByRole("treeitem", { name: "feature/merged" })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Delete" }).click();
    await screen.getByRole("menuitem", { name: "Both…" }).click();

    const confirmation = screen.getByRole("alertdialog", {
      name: "Delete feature/merged here and on origin?",
    });
    await expect.element(confirmation).toBeVisible();
    expect(environment.requested).not.toHaveBeenCalled();
    await confirmation
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("delete", {
        ...scope,
        branches: [
          {
            local: { name: "feature/merged", target: main },
            remote: { name: "feature/merged", remote: "origin", target: main },
          },
        ],
        force: false,
        reviewed: [],
      });
    await expect.element(confirmation).not.toBeInTheDocument();
    await expect
      .element(screen.getByText("Deleted feature/merged"))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Undo" }))
      .not.toBeInTheDocument();
  });

  it("reports a remote that refused the deletion and offers Undo for the branches it did delete", async () => {
    const environment = await refsEnvironment();
    environment.failRemotesNext({
      _tag: "BranchMoved",
      name: "origin/feature/merged",
    });
    const screen = await renderBranches(environment);
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "feature/merged" }).click();
    await tree
      .getByRole("treeitem", { name: "feature/done" })
      .click({ modifiers: ["ControlOrMeta"] });
    await tree
      .getByRole("treeitem", { name: "feature/done" })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Delete" }).click();
    await screen.getByRole("menuitem", { name: "Both…" }).click();
    await screen
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();

    await expect
      .element(
        screen.getByText("origin/feature/merged changed since it was shown."),
      )
      .toBeVisible();
    const done = tree.getByRole("treeitem", { name: "feature/done" });
    await expect.element(done).not.toBeInTheDocument();
    await expect
      .element(tree.getByRole("treeitem", { name: "feature/merged" }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(done).toBeVisible();
    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("restore", {
        ...scope,
        branches: [
          { name: "feature/done", target: main, entries: [rebaseSetting] },
        ],
      });
  });

  it("names the branches that would lose commits before deleting and reports a remote that refused part of it", async () => {
    const environment = await refsEnvironment();
    environment.keepUnmerged("feature/spike", {
      commits: [
        { oid: spike, subject: "Try refs index" },
        { oid: "c".repeat(40), subject: "Measure refs parse" },
      ],
      count: 4,
    });
    environment.failRemotesNext({
      _tag: "BranchMoved",
      name: "origin/feature/merged",
    });
    const opened = vi.fn();
    const screen = await renderBranches(
      environment,
      undefined,
      undefined,
      undefined,
      opened,
    );
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "feature/merged" }).click();
    await tree
      .getByRole("treeitem", { name: "feature/spike" })
      .click({ modifiers: ["ControlOrMeta"] });
    await tree
      .getByRole("treeitem", { name: "feature/spike" })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Delete" }).click();
    await screen.getByRole("menuitem", { name: "Both…" }).click();
    const confirmation = screen.getByRole("alertdialog", {
      name: "Delete 2 branches?",
    });
    await expect
      .element(confirmation)
      .toHaveAccessibleDescription("1 of 2 lose commits");
    const targets = confirmation.getByRole("listitem");
    await expect
      .element(targets.nth(0))
      .toHaveTextContent("feature/mergedLocalOn origin");
    await expect
      .element(targets.nth(1))
      .toMatchTextContent(/Loses 4 commits.*and 2 more/);
    await confirmation
      .getByRole("button", { name: /Measure refs parse/ })
      .click();
    expect(opened).toHaveBeenCalledWith("c".repeat(40));
    await confirmation
      .getByRole("button", { name: "Delete", exact: true })
      .click();

    await expect
      .poll(() => environment.requested)
      .toHaveBeenLastCalledWith("delete", {
        ...scope,
        branches: [
          {
            local: { name: "feature/merged", target: main },
            remote: { name: "feature/merged", remote: "origin", target: main },
          },
          { local: { name: "feature/spike", target: spike } },
        ],
        force: false,
        reviewed: [
          {
            branch: { local: { name: "feature/spike", target: spike } },
            count: 4,
          },
        ],
      });
    await expect
      .element(
        screen.getByText("origin/feature/merged changed since it was shown."),
      )
      .toBeVisible();
    await expect.element(confirmation).not.toBeInTheDocument();
    await expect
      .element(tree.getByRole("treeitem", { name: "feature/spike" }))
      .not.toBeInTheDocument();
  });

  it("opens the branch menu from the keyboard and shows why a branch in another worktree cannot be renamed", async () => {
    const screen = await renderBranches(await refsEnvironment());
    await screen
      .getByRole("treeitem", { name: "topic, linked worktree" })
      .click();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");

    await expect
      .element(screen.getByRole("menuitem", { name: /Rename/ }))
      .toMatchTextContent(/In another worktree/);
  });

  it("creates a lightweight tag from the graph menu and deletes it from the sidebar", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike);
    await screen
      .getByRole("button", { name: `Commit ${spike.slice(0, 8)}` })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: "Tag…" }).click();
    const name = screen.getByRole("textbox", {
      name: `New tag at ${spike.slice(0, 8)}`,
    });
    await expect.element(name).toHaveFocus();

    await expect.element(screen.getByText(/^Lightweight tag/)).toBeVisible();
    await userEvent.keyboard("v1.0{Enter}");
    const tag = screen.getByRole("treeitem", { name: "v1.0" });
    await expect.element(tag).toBeVisible();
    expect(environment.requested).toHaveBeenCalledWith("createTag", {
      ...scope,
      name: "v1.0",
      target: spike,
    });

    await tag.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Delete" }).click();
    await screen.getByRole("menuitem", { name: /^Local/ }).click();
    const confirmation = screen.getByRole("alertdialog", {
      name: "Delete v1.0?",
    });
    await expect.element(confirmation).toBeVisible();
    expect(environment.requested).not.toHaveBeenCalledWith(
      "deleteTag",
      expect.anything(),
    );
    await confirmation
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect.element(tag).not.toBeInTheDocument();
    expect(environment.requested).toHaveBeenCalledWith("deleteTag", {
      ...scope,
      tags: [{ name: "v1.0", object: spike }],
      local: true,
    });
  });

  it("creates an annotated tag from a message and shows its annotation under the row", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike);
    await screen
      .getByRole("button", { name: `Commit ${spike.slice(0, 8)}` })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: "Tag…" }).click();

    await userEvent.keyboard("v2.0");
    await screen
      .getByRole("textbox", { name: "Tag message" })
      .fill("Release 2.0");
    await expect.element(screen.getByText(/^Annotated tag/)).toBeVisible();
    await screen.getByRole("textbox", { name: "Filter branches" }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "Tag message" }))
      .toHaveValue("Release 2.0");
    await screen.getByRole("button", { name: "Create tag" }).click();

    await expect
      .element(screen.getByRole("treeitem", { name: "v2.0" }))
      .toBeVisible();
    expect(environment.requested).toHaveBeenCalledWith("createTag", {
      ...scope,
      name: "v2.0",
      target: spike,
      message: "Release 2.0",
    });
    const details = screen.getByRole("region", { name: "v2.0 details" });
    await expect.element(details).toMatchTextContent("Release 2.0");
    await expect.element(details).toMatchTextContent("Tag author");
    await expect
      .element(details)
      .toMatchTextContent(
        `tag ${annotated.slice(0, 8)} → commit ${spike.slice(0, 8)}`,
      );
  });

  it("pushes the selected tags to a remote and deletes one there after confirming", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment);
    await screen.getByRole("treeitem", { name: "Tags" }).click();
    await screen.getByRole("treeitem", { name: "v0.9" }).click();
    await screen
      .getByRole("treeitem", { name: "v0.8" })
      .click({ modifiers: ["ControlOrMeta"] });

    await screen
      .getByRole("treeitem", { name: "v0.8" })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Push tags to origin" }).click();
    await expect
      .element(screen.getByText("Pushed v0.9 and v0.8 to origin"))
      .toBeVisible();
    expect(environment.requested).toHaveBeenCalledWith("pushTags", {
      ...scope,
      remote: "origin",
      tags: ["v0.9", "v0.8"],
    });

    await screen.getByRole("treeitem", { name: "v0.9" }).click();
    await screen
      .getByRole("treeitem", { name: "v0.9" })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Delete" }).click();
    await screen.getByRole("menuitem", { name: "On origin…" }).click();
    const confirmation = screen.getByRole("alertdialog", {
      name: "Delete v0.9 on origin?",
    });
    await confirmation
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    expect(environment.requested).toHaveBeenLastCalledWith("deleteTag", {
      ...scope,
      tags: [{ name: "v0.9", object: main }],
      local: false,
      remote: "origin",
    });
    await expect
      .element(screen.getByText("Deleted v0.9", { exact: true }))
      .toBeVisible();
  });

  it("asks before pushing a tag whose commits no branch of the remote has", async () => {
    const environment = await refsEnvironment();
    environment.rejectNext("pushTags", {
      _tag: "TagsUnpublished",
      commits: 3,
      fingerprint: "f".repeat(64),
    });
    const screen = await renderBranches(environment);
    await screen.getByRole("treeitem", { name: "Tags" }).click();
    await screen
      .getByRole("treeitem", { name: "v0.8" })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: /^Push/ }).click();

    const confirmation = screen.getByRole("alertdialog", {
      name: "Push v0.8 to origin?",
    });
    await expect
      .element(confirmation)
      .toMatchTextContent("Also pushes 3 commits");
    await confirmation.getByRole("button", { name: "Push" }).click();

    await expect
      .element(screen.getByText("Pushed v0.8 to origin"))
      .toBeVisible();
    expect(environment.requested).toHaveBeenLastCalledWith("pushTags", {
      ...scope,
      remote: "origin",
      tags: ["v0.8"],
      confirmation: "f".repeat(64),
    });
  });

  it("runs a graph tag label's menu through the sidebar instead of the commit menu", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike, undefined, {
      name: "v0.9",
      type: "tag",
    });

    await screen
      .getByText("v0.9", { exact: true })
      .first()
      .click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Create", exact: true }))
      .not.toBeInTheDocument();
    await screen.getByRole("menuitem", { name: "Delete" }).click();
    await screen.getByRole("menuitem", { name: /^Local/ }).click();
    await screen
      .getByRole("alertdialog", { name: "Delete v0.9?" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();

    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("deleteTag", {
        ...scope,
        tags: [{ name: "v0.9", object: main }],
        local: true,
      });
  });

  it("renames a branch from its graph label even when the sidebar hides its row", async () => {
    const environment = await refsEnvironment();
    const screen = await renderBranches(environment, spike, undefined, {
      name: "feature/wip",
      type: "branch",
    });
    await screen.getByRole("textbox", { name: "Filter branches" }).fill("main");
    await expect
      .element(screen.getByRole("treeitem", { name: "feature/wip" }))
      .not.toBeInTheDocument();

    await screen
      .getByText("feature/wip", { exact: true })
      .first()
      .click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Switch" }))
      .toBeVisible();
    await screen.getByRole("menuitem", { name: /^Rename/ }).click();
    const field = screen.getByRole("textbox", { name: "Rename feature/wip" });
    await expect.element(field).toHaveFocus();
    await field.fill("feature/named");
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => environment.requested)
      .toHaveBeenCalledWith("rename", {
        ...scope,
        expectedTarget: spike,
        name: "feature/wip",
        newName: "feature/named",
      });
  });

  it("reports a tag that could not be deleted", async () => {
    const environment = await refsEnvironment();
    environment.rejectNext("deleteTag", { _tag: "RefMissing", name: "v0.9" });
    const screen = await renderBranches(environment);
    await screen.getByRole("treeitem", { name: "Tags" }).click();
    await screen.getByRole("treeitem", { name: "v0.9" }).click();

    await userEvent.keyboard("{Delete}");
    await screen
      .getByRole("alertdialog", { name: "Delete v0.9?" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();

    await expect
      .element(screen.getByText("v0.9 no longer exists."))
      .toBeVisible();
  });
});

type UnmergedCommits = Omit<UnmergedBranch, "branch">;

type RefFailure = RouteFailure<
  | (typeof RepositoryBranchesApi)[keyof typeof RepositoryBranchesApi]
  | typeof RepositoryTagsApi.delete
  | typeof RepositoryPushApi.pushTags
>;

const rebaseSetting = { key: "rebase", value: "true" };

async function refsEnvironment() {
  const requested = vi.fn<(route: RefRoute, command: unknown) => void>();
  const rejections = new Map<RefRoute, RefFailure>();
  const unmergedBranches = new Map<string, UnmergedCommits>();
  let remoteFailure: RepositoryBranchesDeleted["failure"];
  let current = refs();
  let stashesRead: Promise<void> | undefined;
  const reply = <Route extends EnvironmentRoute>(
    name: RefRoute,
    route: Route,
    answer: (command: RouteInput<Route>) => RouteSuccess<Route>,
  ) =>
    respond(route, async (command) => {
      requested(name, command);
      const failure = rejections.get(name);
      rejections.delete(name);
      if (failure !== undefined) throw rejected(failure);
      return answer(command);
    });
  const lostOn = (deleting: readonly BranchDeletion[]) =>
    deleting.flatMap((branch) => {
      const lost = unmergedBranches.get(branch.local?.name ?? "");
      return lost === undefined ? [] : [{ branch, ...lost }];
    });
  const branches = (
    change: (
      branches: RepositoryRefs["branches"],
    ) => RepositoryRefs["branches"],
  ) => {
    current = { ...current, branches: change(current.branches) };
  };
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryStashesApi.list, async () => {
      await stashesRead;
      return { stashes: [], truncated: false };
    }),
    respond(RepositoryRefsApi.read, async () => current),
    reply("create", RepositoryBranchesApi.create, ({ name }) => {
      const branch = { name, target: main };
      branches((all) => [...all, branch]);
      return branch;
    }),
    reply("restore", RepositoryBranchesApi.restore, (command) => {
      const taken = command.branches
        .map(({ name }) => name)
        .filter((name) => current.branches.some((same) => same.name === name));
      branches((all) => [
        ...all,
        ...command.branches
          .filter(({ name }) => !taken.includes(name))
          .map(({ name, target }) => ({ name, target })),
      ]);
      return { taken };
    }),
    reply("rename", RepositoryBranchesApi.rename, (command) => {
      const branch = {
        ...current.branches.find(({ name }) => name === command.name),
        name: command.newName,
        target: spike,
      };
      branches((all) =>
        all.map((existing) =>
          existing.name === command.name ? branch : existing,
        ),
      );
      return { branch, previousName: command.name };
    }),
    reply(
      "setUpstream",
      RepositoryBranchesApi.setUpstream,
      ({ name, upstream: next }) => {
        const branch = {
          name,
          target: spike,
          ...(next === null
            ? {}
            : { upstream: upstream(`${next.remote}/${next.name}`) }),
        };
        branches((all) =>
          all.map((existing) => (existing.name === name ? branch : existing)),
        );
        return branch;
      },
    ),
    reply("delete", RepositoryBranchesApi.delete, (command) => {
      const unmerged =
        command.force || command.reviewed?.length
          ? []
          : lostOn(command.branches);
      const failure = remoteFailure;
      remoteFailure = undefined;
      const deleted = command.branches.filter(
        (branch) =>
          !unmerged.some((entry) => entry.branch === branch) &&
          (failure === undefined || branch.remote === undefined),
      );
      const settings = deleted.flatMap(({ local }) =>
        local === undefined
          ? []
          : [{ name: local.name, entries: [rebaseSetting] }],
      );
      const removed = (name: string, remote?: string) =>
        deleted.some((branch) =>
          remote === undefined
            ? branch.local?.name === name
            : branch.remote?.name === name && branch.remote.remote === remote,
        );
      branches((all) => all.filter(({ name }) => !removed(name)));
      current = {
        ...current,
        remoteBranches: current.remoteBranches.filter(
          ({ name, remote }) => !removed(name, remote),
        ),
      };
      return failure === undefined
        ? { deleted, settings, unmerged }
        : { deleted, settings, unmerged, failure };
    }),
    respond(RepositoryBranchesApi.unmerged, async (command) =>
      lostOn(command.branches),
    ),
    respond(BranchSettlingApi.settings, async () =>
      branchSettings({ deleteSettledAfter: 7 }),
    ),
    reply("settle", BranchSettlingApi.settle, ({ names, settled }) => {
      branches((all) =>
        all.map((branch) => {
          if (!names.includes(branch.name)) return branch;
          const { settled: _previous, ...active } = branch;
          return settled ? { ...active, settled: "2026-10-03" } : active;
        }),
      );
      return {};
    }),
    reply("createTag", RepositoryTagsApi.create, (command) => {
      const tag = {
        name: command.name,
        target: command.target,
        ...(command.message === undefined ? {} : { object: annotated }),
      };
      current = { ...current, tags: [...current.tags, tag] };
      return tag;
    }),
    reply("deleteTag", RepositoryTagsApi.delete, (command) => {
      current = {
        ...current,
        tags: current.tags.filter(
          ({ name }) => !command.tags.some((tag) => tag.name === name),
        ),
      };
      return { deleted: command.tags.map(({ name }) => name) };
    }),
    reply("pushTags", RepositoryPushApi.pushTags, ({ remote, tags }) => ({
      remote,
      pushed: tags,
      upToDate: [],
    })),
    respond(RepositoryTagsApi.annotation, async ({ name }) => ({
      name,
      object: annotated,
      target: spike,
      tagger: { name: "Tag author", date: "2026-09-25T17:40:00+03:00" },
      message: "Release 2.0",
      signed: false,
    })),
    reply("checkout", RepositoryRefsApi.checkout, (command) => {
      const head = { branch: revisionName(command.target), commit: spike };
      current = {
        ...current,
        worktrees: current.worktrees.map((worktree) =>
          worktree.path === command.worktreePath
            ? { ...worktree, head }
            : worktree,
        ),
      };
      return {
        head,
        stash: "none" as const,
        worktreePath: command.worktreePath,
      };
    }),
  );
  return {
    requested,
    rejectNext: (route: RefRoute, failure: RefFailure) =>
      rejections.set(route, failure),
    createElsewhere: (name: string) =>
      branches((all) => [...all, { name, target: main }]),
    keepUnmerged: (name: string, lost: UnmergedCommits) =>
      unmergedBranches.set(name, lost),
    failRemotesNext: (
      failure: NonNullable<RepositoryBranchesDeleted["failure"]>,
    ) => {
      remoteFailure = failure;
    },
    holdStashesRead: () => {
      const held = Promise.withResolvers<void>();
      stashesRead = held.promise;
      return held;
    },
    environment: { requests },
  };
}

type RefLabel = ComponentProps<typeof CommitRefPill>["label"];

function renderBranches(
  environment: Awaited<ReturnType<typeof refsEnvironment>>,
  createBranchAt?: string,
  onBranchRenamed: (rename: BranchRename) => void = () => undefined,
  label?: RefLabel,
  onOpenCommit: (oid: string) => void = () => undefined,
) {
  return render(
    <RepositoryScopeProvider
      scope={repositoryScope({ ...scope, logicalRepositoryId: repositoryId })}
    >
      <BranchWorkspace
        createBranchAt={createBranchAt}
        onBranchRenamed={onBranchRenamed}
        onOpenCommit={onOpenCommit}
        label={label}
      />
    </RepositoryScopeProvider>,
    { environment: environment.environment },
  );
}

function BranchWorkspace({
  createBranchAt,
  onBranchRenamed,
  onOpenCommit,
  label,
}: {
  readonly createBranchAt: string | undefined;
  readonly onBranchRenamed: (rename: BranchRename) => void;
  readonly onOpenCommit: (oid: string) => void;
  readonly label: RefLabel | undefined;
}) {
  return (
    <>
      {createBranchAt === undefined ? null : (
        <CommitActionMenu
          actions={[
            createRefMenu(createBranchAt, { connected: true, writable: true }),
          ].filter((action) => action !== undefined)}
          restoreFocus={() => undefined}
        >
          {label !== undefined ? (
            <div>
              <GraphRefAppearance
                colors={new Map()}
                remoteProviders={undefined}
                operations={{
                  compare: noCompareActions,
                  merge: noMergeActions,
                  rebase: noRebaseActions,
                  reset: noResetActions,
                }}
              >
                <CommitRefPill label={label} />
              </GraphRefAppearance>
            </div>
          ) : (
            <button type="button">Commit {createBranchAt.slice(0, 8)}</button>
          )}
        </CommitActionMenu>
      )}
      <div style={{ height: 520, width: 320 }}>
        <BranchesSidebarFixture
          onBranchRenamed={onBranchRenamed}
          onOpenCommit={onOpenCommit}
        />
      </div>
    </>
  );
}

function refs(): RepositoryRefs {
  return repositoryRefs({
    branches: [
      { name: "main", target: main, worktreePath: mainPath },
      {
        name: "feature/merged",
        target: main,
        upstream: upstream("origin/feature/merged"),
      },
      { name: "feature/done", target: main },
      { name: "feature/spike", target: spike },
      { name: "feature/wip", target: spike },
      { name: "topic", target: main, worktreePath: topicPath },
    ],
    remoteBranches: [
      { name: "feature/merged", remote: "fork", target: main },
      { name: "feature/merged", remote: "origin", target: main },
      { name: "main", remote: "origin", target: main },
      { name: "release", remote: "origin", target: main },
    ],
    remoteProviders: [{ remote: "origin", provider: "git" }],
    tags: [
      { name: "v0.9", target: main },
      { name: "v0.8", target: spike },
    ],
    worktrees: mainAndTopicWorktrees(),
  });
}

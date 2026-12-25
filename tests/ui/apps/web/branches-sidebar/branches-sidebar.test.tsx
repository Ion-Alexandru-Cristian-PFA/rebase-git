import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  type CheckoutRepositoryRef,
  type RepositoryCheckedOut,
  type RepositoryRefs,
  RepositoryRefsApi,
  type RepositoryRefTarget,
  type RevisionTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryTagsApi } from "#contracts/repository-refs/repository-tags.contract.ts";
import {
  type RepositoryStash,
  RepositoryStashesApi,
} from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { SignatureVerificationApi } from "#contracts/signature-verification/signature-verification.contract.ts";
import { BranchesSidebarFixture } from "#tests-support/branches-sidebar-fixture.tsx";
import {
  type FakeRoute,
  fakeRequests,
  idleOperation,
  rejected,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  commitId,
  fetchStatus,
  mainAndTopicWorktrees,
  mainPath,
  repositoryId,
  repositoryOperation,
  repositoryRefs,
  repositoryScope,
  repositoryStash,
  tagAnnotation,
  topicPath,
  upstream,
  verifiedSignature,
  worktree,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { historyRefKey } from "#web/features/commit-graph/scope/history-scope.ts";
import { useOffersThatStillApply } from "#web/features/notifications/notifications.tsx";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import {
  revisionName,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { useStashList } from "#web/features/stashes/stashes.ts";
import {
  type RepositoryScope,
  RepositoryScopeProvider,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

describe("branches sidebar", () => {
  beforeEach(() => localStorage.clear());

  it("scrolls every section in one list with their headers pinned and moves through them with the keyboard", async () => {
    const current = refs();
    const numbered = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        name: `${prefix}-${String(index).padStart(2, "0")}`,
      }));
    const { screen } = await renderSidebar({
      refs: {
        ...current,
        branches: [...current.branches, ...numbered("local", 40)],
        remoteBranches: numbered("remote", 30).map((branch) => ({
          ...branch,
          remote: "origin",
        })),
        truncated: { ...current.truncated, tags: true },
      },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const local = tree.getByRole("treeitem", {
      name: "Local (43)",
      exact: true,
    });
    const origin = tree.getByRole("treeitem", {
      name: "origin (30)",
      exact: true,
    });
    const tags = tree.getByRole("treeitem", { name: "Tags (1+)", exact: true });
    const bounds = (element: { element: () => Element }) =>
      element.element().getBoundingClientRect();
    const fromTop = (element: { element: () => Element }) =>
      bounds(element).top - bounds(tree).top;
    const fromBottom = (element: { element: () => Element }) =>
      bounds(tree).bottom - bounds(element).bottom;
    await expect.element(tags).toBeVisible();
    expect(fromBottom(tags)).toBeGreaterThanOrEqual(0);
    expect(fromBottom(tags)).toBeLessThan(12);
    expect(fromTop(local)).toBeGreaterThanOrEqual(0);
    expect(fromTop(local)).toBeLessThan(4);

    await origin.click();
    await expect.element(origin).toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => Math.abs(fromTop(origin))).toBeLessThan(4);
    expect(fromBottom(tags)).toBeGreaterThanOrEqual(0);
    expect(fromBottom(tags)).toBeLessThan(12);

    tree.element().focus();
    await userEvent.keyboard("{End}");
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", tags.element().id);
    await expect.element(tags).toBeVisible();
    await userEvent.keyboard("{ArrowUp}".repeat(31));
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", origin.element().id);
    await userEvent.keyboard("{ArrowUp}");
    const lastLocal = tree.getByRole("treeitem", {
      name: "topic, linked worktree",
    });
    await expect.element(lastLocal).toBeVisible();
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", lastLocal.element().id);
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", origin.element().id);
  });

  it("switches views from the keyboard and remembers the choice after remounting", async () => {
    const { screen } = await renderSidebar();
    const treeView = screen.getByRole("button", { name: "Tree view" });
    await expect.element(treeView).toHaveAttribute("aria-pressed", "true");
    treeView.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(treeView).toHaveAttribute("aria-pressed", "false");
    await screen.unmount();
    const reopened = await renderSidebar();
    await expect
      .element(reopened.screen.getByRole("button", { name: "Tree view" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("remembers the open sections and folders of the repository after remounting", async () => {
    const environmentId = crypto.randomUUID();
    const { screen } = await renderSidebar({
      refs: nestedRefs(),
      environmentId,
    });
    await screen.getByRole("treeitem", { name: "Tags (1)" }).click();
    await screen.getByRole("treeitem", { name: "bugfix", exact: true }).click();
    await expect
      .element(screen.getByRole("treeitem", { name: "bugfix/login" }))
      .not.toBeInTheDocument();
    await screen.unmount();

    const reopened = await renderSidebar({
      refs: nestedRefs(),
      environmentId,
    });

    await expect
      .element(reopened.screen.getByRole("treeitem", { name: "v1.0.0" }))
      .toBeVisible();
    await expect
      .element(reopened.screen.getByRole("treeitem", { name: "bugfix/login" }))
      .not.toBeInTheDocument();
  });

  it("marks branches of other worktrees and branches that were never pushed", async () => {
    const { screen } = await renderSidebar();
    await expect
      .element(
        screen.getByRole("treeitem", {
          name: "topic, linked worktree, never pushed",
        }),
      )
      .toHaveTextContent("topic");
    await expect
      .element(screen.getByRole("treeitem", { name: "feature, never pushed" }))
      .toBeVisible();
  });

  it("extends the selection with Shift, selects a section, copies names and types into the filter", async () => {
    const { screen } = await renderSidebar();
    const copied = vi.spyOn(navigator.clipboard, "writeText");
    copied.mockResolvedValue();
    const tree = screen.getByRole("tree", { name: "Branches" });
    const row = (name: RegExp) => tree.getByRole("treeitem", { name });
    await row(/^main/).click();

    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    for (const name of [/^feature/, /^main/, /^topic/])
      await expect.element(row(name)).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
    await expect
      .element(row(/^topic/))
      .toHaveAttribute("aria-selected", "false");

    await userEvent.keyboard("{Control>}ac{/Control}");
    expect(copied).toHaveBeenLastCalledWith("main\nfeature\ntopic");

    await userEvent.keyboard("rel");
    const filter = screen.getByRole("textbox", { name: "Filter branches" });
    await expect.element(filter).toHaveFocus();
    await expect.element(filter).toHaveValue("rel");
  });

  it("copies branches that are not next to each other, picked from the keyboard", async () => {
    const { screen } = await renderSidebar();
    const copied = vi.spyOn(navigator.clipboard, "writeText");
    copied.mockResolvedValue();
    const tree = screen.getByRole("tree", { name: "Branches" });
    const row = (name: RegExp) => tree.getByRole("treeitem", { name });
    await row(/^main/).click();

    await userEvent.keyboard("{Control>}{ArrowDown}{ArrowDown}{/Control}");
    await expect.element(row(/^main/)).toHaveAttribute("aria-selected", "true");
    await expect
      .element(row(/^topic/))
      .toHaveAttribute("aria-selected", "false");
    await userEvent.keyboard("{Control>} {ArrowUp}c{/Control}");

    await expect
      .element(row(/^feature/))
      .toHaveAttribute("aria-selected", "false");
    expect(copied).toHaveBeenLastCalledWith("main\ntopic");

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.element(screen.getByRole("menu")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(row(/^main/)).toHaveAttribute("aria-selected", "true");
    await expect
      .element(row(/^topic/))
      .toHaveAttribute("aria-selected", "true");
  });

  it("keeps the keys on the selected branch while the focus moves", async () => {
    const { screen } = await renderSidebar();
    const copied = vi.spyOn(navigator.clipboard, "writeText");
    copied.mockResolvedValue();
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: /^main/ }).click();

    await userEvent.keyboard("{Control>}{ArrowDown}c{/Control}");

    expect(copied).toHaveBeenLastCalledWith("main");
  });

  it("starts branches from the Local header or a folder and deletes a folder's branches", async () => {
    const current = nestedRefs();
    const deleted = vi.fn();
    const { screen } = await renderSidebar({
      routes: [
        respond(RepositoryBranchesApi.delete, async ({ branches }) => {
          deleted(branches.map(({ local }) => local?.name));
          return { deleted: branches, settings: [], unmerged: [] };
        }),
      ],
      refs: {
        ...current,
        branches: current.branches.map((branch) => ({
          ...branch,
          target: commitId,
        })),
      },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    await screen.getByRole("button", { name: "New branch" }).click();
    const field = screen.getByRole("textbox", { name: "New branch from main" });
    await expect.element(field).toHaveFocus();
    await userEvent.keyboard("{Escape}");

    await tree.getByRole("treeitem", { name: "feature", exact: true }).click();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen
      .getByRole("menuitem", { name: "New branch in feature…" })
      .click();
    await expect.element(field).toHaveValue("feature/");
    await userEvent.keyboard("{Escape}");

    await tree.getByRole("treeitem", { name: "feature", exact: true }).click();
    await userEvent.keyboard("{Delete}");
    await expect.element(screen.getByText("Deleted 3 branches")).toBeVisible();
    expect(deleted).toHaveBeenCalledWith([
      "feature/zeta",
      "feature/api/zeta",
      "feature/api/alpha",
    ]);
  });

  it("shows the rows of an open section that are scrolled away before it closes the section", async () => {
    const { screen } = await renderSidebar({
      refs: { ...refs(), remoteBranches: remoteBranches(30) },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const origin = tree.getByRole("treeitem", { name: "origin (30)" });
    const tags = tree.getByRole("treeitem", { name: "Tags (1)" });
    const tag = tree.getByRole("treeitem", { name: "v1.0.0" });
    await tags.click();
    await origin.click();
    await expect.element(tag).not.toBeInTheDocument();

    await tags.click();
    await expect.element(tag).toBeInViewport({ ratio: 1 });
    await expect.element(tags).toHaveAttribute("aria-expanded", "true");

    await tags.click();
    await expect.element(tags).toHaveAttribute("aria-expanded", "false");
  });

  it("says a tag detached HEAD and offers a branch for the commits left behind", async () => {
    const { screen } = await renderSidebar({
      routes: [
        respond(RepositoryRefsApi.checkout, async ({ worktreePath }) => ({
          head: { commit: commitId },
          stash: "none" as const,
          left: { oid: "b".repeat(40), commits: 2 },
          worktreePath,
        })),
      ],
    });
    await screen
      .getByRole("textbox", { name: "Filter branches" })
      .fill("v1.0.0");
    await userEvent.keyboard("{Enter}");

    await expect
      .element(screen.getByText("HEAD detached at v1.0.0"))
      .toBeInTheDocument();
    await expect
      .element(screen.getByText("You left 2 commits on no branch"))
      .toBeVisible();
    await screen.getByRole("button", { name: "Create branch" }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "New branch from bbbbbbb" }))
      .toHaveFocus();
  });

  it("navigates nested folders and checks out the full branch name", async () => {
    const { screen, checkouts } = await renderSidebar({ refs: nestedRefs() });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const feature = tree.getByRole("treeitem", {
      name: "feature",
      exact: true,
    });
    await feature.click();
    tree.element().focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    const api = tree.getByRole("treeitem", {
      name: "feature/api",
      exact: true,
    });
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", api.element().id);
    await userEvent.keyboard("{ArrowRight}");
    const alpha = tree.getByRole("treeitem", { name: "feature/api/alpha" });
    await expect.element(alpha).toHaveAttribute("aria-level", "4");
    await expect.element(alpha).toHaveTextContent("alpha");
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => checkouts)
      .toHaveBeenLastCalledWith({
        _tag: "LocalBranch",
        name: "feature/api/alpha",
      });
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await expect.element(api).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowLeft}");
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", feature.element().id);
    const filter = screen.getByRole("textbox", { name: "Filter branches" });
    await filter.fill("api/alpha");
    await expect.element(alpha).toBeVisible();
    await expect.element(api).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the folder of the current branch open after switching away from it", async () => {
    const current = nestedRefs();
    const on = (branch: string): RepositoryRefs => ({
      ...current,
      branches: current.branches.map(
        ({ worktreePath: _, ...rest }): RepositoryRefs["branches"][number] =>
          rest.name === branch ? { ...rest, worktreePath: mainPath } : rest,
      ),
      worktrees: [worktree(mainPath, branch)],
    });
    const { publish, screen } = await renderSidebar({
      refs: on("feature/api/alpha"),
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const alpha = tree.getByRole("treeitem", { name: /^feature\/api\/alpha/ });
    await expect.element(alpha).toHaveTextContent("feature/api/alpha");
    await expect.element(alpha).toHaveAttribute("aria-level", "2");

    publish(on("main"));

    await expect.element(alpha).toHaveAttribute("aria-level", "4");
    await expect.element(alpha).toBeVisible();
  });

  it("right-aligns compact sync counts and keeps exact counts in their labels", async () => {
    const current = refs();
    const withUpstream = (
      sync: Parameters<typeof upstream>[1],
    ): RepositoryRefs => ({
      ...current,
      branches: current.branches.map((branch) =>
        branch.name === "feature"
          ? { ...branch, upstream: upstream("origin/feature", sync) }
          : branch,
      ),
    });
    const { screen, publish } = await renderSidebar({
      refs: withUpstream({ ahead: 2, behind: 79 }),
    });
    const feature = screen.getByRole("treeitem", { name: "feature" });
    await expect
      .element(feature.getByRole("img", { name: "2 commits to push" }))
      .toHaveTextContent("2");
    const pull = feature.getByRole("img", { name: "79 commits to pull" });
    await expect.element(pull).toHaveTextContent("79");
    expect(
      feature.element().getBoundingClientRect().right -
        feature
          .getByRole("img", { name: "2 commits to push" })
          .element()
          .getBoundingClientRect().right,
    ).toBeLessThan(8);

    publish(withUpstream({ ahead: 12_400, behind: 1_240 }));
    await expect
      .element(feature.getByRole("img", { name: "1240 commits to pull" }))
      .toHaveTextContent("1.2k");
    await expect
      .element(feature.getByRole("img", { name: "12400 commits to push" }))
      .toHaveTextContent("12k");

    publish(withUpstream({ gone: true }));
    await expect
      .element(
        screen.getByRole("treeitem", {
          name: "feature, remote branch deleted",
        }),
      )
      .toHaveTextContent("feature");
  });

  it("shows the commit of a branch on a single click and checks out on double click", async () => {
    const current = refs();
    const { checkouts, onShowTip, screen } = await renderSidebar({
      refs: {
        ...current,
        branches: current.branches.map((branch) =>
          branch.name === "feature" ? { ...branch, target: commitId } : branch,
        ),
      },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const feature = tree.getByRole("treeitem", { name: "feature" });

    await feature.click();
    await expect.element(feature).toHaveAttribute("aria-selected", "true");
    await expect.element(feature).toHaveFocus();
    expect(onShowTip).toHaveBeenCalledExactlyOnceWith(commitId, "opened");
    expect(checkouts).not.toHaveBeenCalled();

    await feature.dblClick();
    await expect.poll(() => checkouts).toHaveBeenCalledOnce();
    await expect.element(tree).toHaveAttribute("aria-busy", "false");
    expect(checkouts).toHaveBeenCalledOnce();
    expect(checkouts).toHaveBeenCalledWith({
      _tag: "LocalBranch",
      name: "feature",
    });

    await feature.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Checkout" }).click();
    await expect.poll(() => checkouts).toHaveBeenCalledTimes(2);
    await expect.element(tree).toHaveAttribute("aria-busy", "false");
    expect(checkouts).toHaveBeenLastCalledWith({
      _tag: "LocalBranch",
      name: "feature",
    });
  });

  it("checks out the branch that got the first click when the list moves under a double click", async () => {
    const { checkouts, screen } = await renderSidebar({
      refs: {
        ...refs(),
        remoteBranches: remoteBranches(30),
        tags: [{ name: "v1.0.0", object: commitId }],
      },
      routes: signedTag(),
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "origin (30)" }).click();
    await tree.getByRole("treeitem", { name: "Tags (1)" }).click();
    await tree.getByRole("treeitem", { name: "v1.0.0" }).click();
    await userEvent.wheel(tree, { delta: { y: 4_000 } });
    await expect
      .element(screen.getByRole("button", { name: "Signature: Verified" }))
      .toBeInViewport({ ratio: 1 });
    const pressed = tree.getByRole("treeitem", { name: "remote-27" });
    await expect.element(pressed).toBeInViewport();
    const { left, top, height } = pressed.element().getBoundingClientRect();
    const underPointer = () =>
      document
        .elementFromPoint(left + 60, top + height / 2)
        ?.closest("[role=treeitem]");
    expect(underPointer()).toBe(pressed.element());

    await pressed.click();
    await expect.poll(underPointer).not.toBe(pressed.element());
    const second = { bubbles: true, detail: 2 };
    underPointer()?.dispatchEvent(new MouseEvent("click", second));
    underPointer()?.dispatchEvent(new MouseEvent("dblclick", second));

    await expect
      .poll(() => checkouts.mock.calls)
      .toEqual([
        [{ _tag: "RemoteBranch", name: "remote-27", remote: "origin" }],
      ]);
    await expect.element(pressed).toHaveAttribute("aria-selected", "true");
  });

  it("opens the name of a new branch or tag between the section headers of a scrolled list", async () => {
    const { screen } = await renderSidebar({
      refs: { ...refs(), remoteBranches: remoteBranches(30) },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const header = (name: string) =>
      tree.getByRole("treeitem", { name }).element().getBoundingClientRect();
    const origin = tree.getByRole("treeitem", { name: "origin (30)" });
    await origin.click();
    const source = tree.getByRole("treeitem", { name: "remote-20" });
    const shown = (label: RegExp, above: string, below: string | undefined) =>
      expect
        .poll(() => {
          const field = screen
            .getByRole("textbox", { name: label })
            .element()
            .closest("fieldset")
            ?.getBoundingClientRect();
          const end =
            below === undefined
              ? tree.element().getBoundingClientRect().bottom
              : header(below).top;
          return (
            field !== undefined &&
            field.top >= header(above).bottom &&
            field.bottom <= end
          );
        })
        .toBe(true);

    await userEvent.wheel(tree, { delta: { y: 500 } });
    await source.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: "Branch…" }).click();
    await shown(/^New branch from/, "Local (3)", "origin (30)");
    await userEvent.keyboard("{Escape}");

    await source.click();
    refIntents.emit({ _tag: "DraftRef", kind: "tag", oid: commitId });
    await shown(/^New tag at/, "Tags (1)", undefined);
  });

  it("fast-forwards a tracked branch that is not checked out from its menu with pointer and keyboard", async () => {
    const current = refs();
    const tracked: RepositoryRefs = {
      ...current,
      branches: current.branches.map((branch) =>
        branch.name === "feature"
          ? {
              ...branch,
              upstream: upstream("origin/feature", { behind: 2 }),
            }
          : branch,
      ),
    };
    const pulls = pullRequests();
    const { screen } = await renderSidebar({
      refs: tracked,
      routes: pulls.routes,
    });
    const tree = screen.getByRole("tree", { name: "Branches" });

    await tree
      .getByRole("treeitem", { name: "main, current branch" })
      .click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: /^Rename/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("menuitem", { name: "Checkout" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("menuitem", { name: /^(Pull|Fetch)/ }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    const feature = tree.getByRole("treeitem", { name: "feature" });
    await feature.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Pull 2 commits" }).click();
    await expect.poll(() => pulls.pulled).toHaveBeenLastCalledWith("feature");

    await feature.click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Pull 2 commits" }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    pulls.finish();
    await expect.element(screen.getByText("Pulled feature")).toBeVisible();

    tree.element().focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen.getByRole("menuitem", { name: "Pull 2 commits" }).click();
    await expect.poll(() => pulls.pulled).toHaveBeenCalledTimes(2);
  });

  it("adds and removes refs from history with pointer and keyboard", async () => {
    const shown = new Set([
      historyRefKey({ _tag: "LocalBranch", name: "main" }),
    ]);
    const { onToggleHistoryRef, screen } = await renderSidebar({
      removableHistoryRefKeys: shown,
      selectedHistoryRefKeys: shown,
    });

    await screen.getByRole("treeitem", { name: /^feature/ }).hover();
    await screen.getByRole("button", { name: "Show feature in graph" }).click();
    expect(onToggleHistoryRef).toHaveBeenCalledWith({
      _tag: "LocalBranch",
      name: "feature",
    });

    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "main, current branch" }).click();
    tree.element().focus();
    await userEvent.keyboard(" ");
    expect(onToggleHistoryRef).toHaveBeenLastCalledWith({
      _tag: "LocalBranch",
      name: "main",
    });
    await expect
      .element(screen.getByRole("button", { name: "Hide main from graph" }))
      .toBeVisible();

    await tree.getByRole("treeitem", { name: /^feature/ }).click();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen.getByRole("menuitem", { name: "Show in graph" }).click();
    expect(onToggleHistoryRef).toHaveBeenLastCalledWith({
      _tag: "LocalBranch",
      name: "feature",
    });
  });

  it("offers no switch for a shown branch that cannot be removed", async () => {
    const { screen } = await renderSidebar({
      selectedHistoryRefKeys: new Set([
        historyRefKey({ _tag: "LocalBranch", name: "main" }),
      ]),
    });

    await expect
      .element(screen.getByRole("img", { name: "main is shown in graph" }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: /main (from|to) history/ }))
      .not.toBeInTheDocument();
  });

  it("filters rows and says when nothing matches", async () => {
    const { screen } = await renderSidebar();
    const filter = screen.getByRole("textbox", { name: "Filter branches" });

    await filter.fill("feat");
    await expect
      .element(screen.getByRole("treeitem", { name: "feature" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("treeitem", { name: /main/ }))
      .not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    await expect.element(filter).toHaveValue("");
    const clear = screen.getByRole("button", { name: "Clear filter" });
    await expect.element(clear).not.toBeInTheDocument();

    await filter.fill("feat");
    await clear.click();
    await expect.element(filter).toHaveValue("");
    await expect.element(filter).toHaveFocus();
    await expect.element(clear).not.toBeInTheDocument();

    await filter.fill("missing");
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("No matches");
  });

  it("connects tree focus, navigation, expansion, and activation", async () => {
    const switchWorktree = vi.fn<(worktreePath: string) => void>();
    const { screen } = await renderSidebar({ switchWorktree });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const main = tree.getByRole("treeitem", {
      name: "main, current branch",
    });
    await expect.element(main).toBeVisible();
    await screen.getByRole("textbox", { name: "Filter branches" }).click();
    await userEvent.keyboard("{ArrowDown}");

    await expect.element(tree).toHaveFocus();
    await expect.element(main).toBeVisible();
    await expect
      .element(tree)
      .toHaveAttribute("aria-activedescendant", main.element().id);

    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(switchWorktree).toHaveBeenCalledWith(topicPath);

    await userEvent.keyboard("{End}{ArrowRight}");
    const tag = screen.getByRole("treeitem", { name: "v1.0.0" });
    await expect.element(tag).toBeVisible();
    await userEvent.keyboard(" ");
    await expect.element(tag).not.toBeInTheDocument();
  });

  it("leaves the keys of a control inside the tree to that control", async () => {
    const current = refs();
    const { checkouts, onToggleHistoryRef, screen } = await renderSidebar({
      refs: { ...current, tags: [{ name: "v1.0.0", object: commitId }] },
      routes: signedTag(),
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "Tags (1)" }).click();
    await tree.getByRole("treeitem", { name: "v1.0.0" }).click();
    const signature = screen.getByRole("button", {
      name: "Signature: Verified",
    });
    await expect.element(signature).toBeVisible();
    signature.element().focus();

    await userEvent.keyboard(" ");
    await expect.element(screen.getByText("Signed by Ana Pop.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(screen.getByText("Signed by Ana Pop."))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("Signed by Ana Pop.")).toBeVisible();

    expect(onToggleHistoryRef).not.toHaveBeenCalled();
    expect(checkouts).not.toHaveBeenCalled();
  });

  it("opens the first match of the filter with Enter", async () => {
    const { checkouts, screen } = await renderSidebar();
    await screen.getByRole("treeitem", { name: "topic" }).click();
    const filter = screen.getByRole("textbox", { name: "Filter branches" });

    await filter.fill("e");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(checkouts).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => checkouts.mock.calls)
      .toEqual([[{ _tag: "LocalBranch", name: "feature" }]]);
  });

  it("marks the branch Enter opens from the filter, exact names first, and stays on the current branch", async () => {
    const current = refs();
    const { checkouts, screen } = await renderSidebar({
      refs: {
        ...current,
        branches: [
          { name: "area/feature-next" },
          { name: "area/main-next" },
          ...current.branches,
        ],
      },
    });
    const filter = screen.getByRole("textbox", { name: "Filter branches" });
    const marked = async (name: string) => {
      const row = screen.getByRole("treeitem", { name, exact: true });
      await expect.element(row).toHaveAttribute("aria-selected", "true");
      await expect
        .element(filter)
        .toHaveAttribute("aria-activedescendant", row.element().id);
    };

    await filter.fill("main");
    await marked("main, current branch, never pushed");
    await userEvent.keyboard("{Enter}");
    await filter.fill("feature");
    await marked("feature, never pushed");
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => checkouts.mock.calls)
      .toEqual([[{ _tag: "LocalBranch", name: "feature" }]]);
  });

  it("leaves an Enter that confirms composed text to the input method", async () => {
    const { checkouts, screen } = await renderSidebar();
    const filter = screen.getByRole("textbox", { name: "Filter branches" });
    await filter.fill("feature");

    const handled = !filter.element().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(handled).toBe(false);
    expect(checkouts).not.toHaveBeenCalled();
  });

  it("keeps the scroll position when the active branch disappears while scrolled away", async () => {
    const current = refs();
    const remoteBranches = Array.from({ length: 60 }, (_, index) => ({
      name: `remote-${String(index).padStart(2, "0")}`,
      remote: "origin",
    }));
    const { publish, screen } = await renderSidebar({
      refs: { ...current, remoteBranches },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "origin (60)" }).click();
    await tree.getByRole("treeitem", { name: "remote-00" }).click();
    const last = tree.getByRole("treeitem", { name: "remote-59" });
    await userEvent.wheel(tree, { delta: { y: 4_000 } });
    await expect.element(last).toBeInViewport();

    publish({ ...current, remoteBranches: remoteBranches.slice(1) });

    const replacement = tree.getByRole("treeitem", { name: "remote-01" });
    await expect
      .poll(
        () =>
          document.getElementById(activeDescendant(tree.element()))
            ?.textContent,
      )
      .toContain("remote-01");
    await expect.element(last).toBeInViewport();
    await expect.element(replacement).not.toBeInViewport();

    (tree.element() as HTMLElement).focus({ preventScroll: true });
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(tree.getByRole("treeitem", { name: "remote-02" }))
      .toBeInViewport();
  });

  it("shows a branch that is scrolled away before its menu opens or a key acts on it", async () => {
    const current = refs();
    const topics = Array.from({ length: 60 }, (_, index) => ({
      name: `topic-${String(index).padStart(2, "0")}`,
    }));
    const { screen } = await renderSidebar({
      refs: { ...current, branches: [...current.branches, ...topics] },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const first = tree.getByRole("treeitem", { name: /^topic-00/ });
    await first.click();
    const menu = screen.getByRole("menu");
    for (const keys of ["{Shift>}{F10}{/Shift}", "{Delete}"]) {
      await userEvent.wheel(tree, { delta: { y: 4_000 } });
      await expect.element(first).not.toBeInViewport();

      await userEvent.keyboard(keys);
      await expect.element(first).toBeInViewport();
      await expect.element(menu).not.toBeInTheDocument();
      await expect
        .element(screen.getByRole("alertdialog"))
        .not.toBeInTheDocument();
    }

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.element(menu).toBeVisible();
  });

  it("shows a branch that is scrolled away before Enter opens it", async () => {
    const current = refs();
    const remoteBranches = Array.from({ length: 60 }, (_, index) => ({
      name: `remote-${String(index).padStart(2, "0")}`,
      remote: "origin",
    }));
    const { screen, checkouts } = await renderSidebar({
      refs: { ...current, remoteBranches },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "origin (60)" }).click();
    const first = tree.getByRole("treeitem", { name: "remote-00" });
    await first.click();
    await userEvent.wheel(tree, { delta: { y: 4_000 } });
    await expect.element(first).not.toBeInViewport();

    await userEvent.keyboard("{Enter}");
    await expect.element(first).toBeInViewport();
    expect(checkouts).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    expect(checkouts).toHaveBeenCalledOnce();
  });

  it("shows the selected branch again before Enter once the focus moved away", async () => {
    const current = refs();
    const topics = Array.from({ length: 60 }, (_, index) => ({
      name: `topic-${String(index).padStart(2, "0")}`,
    }));
    const { screen, checkouts } = await renderSidebar({
      refs: { ...current, branches: [...current.branches, ...topics] },
    });
    const first = screen.getByRole("treeitem", { name: /^topic-00/ });
    await first.click();
    await userEvent.keyboard("{Control>}{ArrowDown>50/}{/Control}");
    await expect.element(first).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect.element(first).toBeInViewport();
    expect(checkouts).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    expect(checkouts).toHaveBeenCalledOnce();
  });

  it("keeps the scroll position and the active row when refs refresh while scrolled away", async () => {
    const current = refs();
    const remoteBranches = Array.from({ length: 60 }, (_, index) => ({
      name: `remote-${String(index).padStart(2, "0")}`,
      remote: "origin",
    }));
    const { publish, screen } = await renderSidebar({
      refs: { ...current, remoteBranches },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "origin (60)" }).click();
    const first = tree.getByRole("treeitem", { name: "remote-00" });
    await first.click();
    const last = tree.getByRole("treeitem", { name: "remote-59" });
    await userEvent.wheel(tree, { delta: { y: 4_000 } });
    await expect.element(last).toBeInViewport();

    publish({
      ...current,
      remoteBranches: [
        { name: "incoming", remote: "origin" },
        ...remoteBranches,
      ],
    });

    await expect
      .element(tree.getByRole("treeitem", { name: "origin (61)" }))
      .toBeVisible();
    await expect.element(last).toBeInViewport();
    await expect.element(first).not.toBeInViewport();
    expect(document.getElementById(activeDescendant(tree.element()))).toBe(
      first.element(),
    );
  });

  it("renders idle, loading, fetch error, and retry states", async () => {
    const reads: PromiseWithResolvers<RepositoryRefs>[] = [];
    const requests = fakeRequests(
      idleOperation,
      respond(RepositoryRefsApi.read, () => {
        const read = Promise.withResolvers<RepositoryRefs>();
        reads.push(read);
        return read.promise;
      }),
    );
    const view = (scope: RepositoryScope | undefined) => (
      <RepositoryScopeProvider scope={scope}>
        <div style={{ height: 480, width: 320 }}>
          <BranchesSidebarFixture />
        </div>
      </RepositoryScopeProvider>
    );
    const screen = await render(view(undefined), { environment: { requests } });

    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("No project selected.");

    await screen.rerender(view(repositoryScope({ repositoryId })));
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("Loading branches…");

    await expect.poll(() => reads.length).toBe(1);
    reads[0]?.reject(unanswered);
    await expect
      .element(screen.getByRole("alert"))
      .toMatchTextContent("Rebase stopped responding.");
    await screen.getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => reads.length).toBe(2);
  });

  it("identifies a leftover backup without suggesting the edits still need restoring", async () => {
    const { screen } = await renderSidebar({
      stash: { oid: commitId, outcome: "Backup" },
    });

    await screen.getByRole("treeitem", { name: "feature" }).dblClick();

    await expect.element(screen.getByText("Backup in Stashes.")).toBeVisible();
  });

  it("brings changes that did not fit the new branch back on the branch they were made on", async () => {
    const applied = vi.fn();
    const checkedOut = vi.fn<(branch: string) => void>();
    const { screen } = await renderSidebar({
      routes: [
        respond(RepositoryRefsApi.checkout, async (command) => {
          const branch = revisionName(command.target);
          checkedOut(branch);
          return {
            head: { branch, commit: commitId },
            stash:
              branch === "feature"
                ? { oid: commitId, outcome: "IndexConflict" as const }
                : ("none" as const),
            worktreePath: command.worktreePath,
          };
        }),
        respond(RepositoryStashesApi.apply, async (command) => {
          applied(command);
          return { conflicts: 0 };
        }),
      ],
    });

    await screen.getByRole("treeitem", { name: "feature" }).dblClick();
    await expect
      .element(screen.getByText("Checked out feature without your changes"))
      .toBeVisible();
    await screen.getByRole("button", { name: "Bring back on main" }).click();

    await expect
      .poll(() => applied)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          oid: commitId,
          restoreIndex: true,
          drop: true,
          onlyOn: "main",
        }),
      );
    expect(checkedOut).toHaveBeenLastCalledWith("main");
    await expect
      .element(screen.getByText("Your changes are back on main"))
      .toBeVisible();
  });

  it("keeps offering changes left behind until a list that had their stash loses it", async () => {
    const left = repositoryStash({ oid: commitId, name: "Left behind" });
    let stashes = [] as readonly RepositoryStash[];
    const { screen, publish } = await renderSidebar({
      stash: { oid: commitId, outcome: "IndexConflict" },
      routes: [
        respond(RepositoryStashesApi.list, async () => ({
          stashes,
          truncated: false,
        })),
      ],
    });
    const offer = screen.getByText("Checked out feature without your changes");
    await screen.getByRole("treeitem", { name: "feature" }).dblClick();
    await expect.element(offer).toBeVisible();

    stashes = [left];
    publish(refs());
    await expect
      .element(screen.getByRole("treeitem", { name: "Stashes (1)" }))
      .toBeVisible();
    await expect.element(offer).toBeVisible();
    stashes = [];
    publish(refs());

    await expect.element(offer).not.toBeInTheDocument();
  });

  it("reports conflicts and the retained stash even when checkout fails", async () => {
    const { screen } = await renderSidebar({
      routes: [
        respond(RepositoryRefsApi.checkout, async () => {
          throw rejected({
            _tag: "CheckoutStashKept",
            stash: { oid: commitId, outcome: "Conflicts", conflicts: 2 },
          });
        }),
      ],
    });

    await screen.getByRole("treeitem", { name: "feature" }).dblClick();

    await expect
      .element(screen.getByText("Couldn't switch branches"))
      .toBeVisible();
    await expect
      .element(screen.getByText("2 files have conflicts. Saved in Stashes."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Open changes" }))
      .toBeVisible();
  });

  it("announces checkout progress and failures and ignores another checkout while one runs", async () => {
    const refusal = rejected({
      _tag: "CheckoutRejected",
      reason: "LocalChanges",
    });
    let answer = (): Promise<RepositoryCheckedOut> => Promise.reject(refusal);
    const checkouts = vi.fn(() => answer());
    const { screen } = await renderSidebar({
      routes: [respond(RepositoryRefsApi.checkout, checkouts)],
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    const feature = tree.getByRole("treeitem", { name: "feature" });

    await feature.dblClick();
    await expect
      .element(screen.getByText("Couldn't switch branches"))
      .toBeVisible();
    await expect
      .element(screen.getByText("Local changes would be overwritten."))
      .toBeVisible();
    await expect.element(feature).toHaveAttribute("aria-selected", "true");

    answer = () => new Promise(() => undefined);
    await feature.dblClick();
    await expect.element(tree).toHaveAttribute("aria-busy", "true");
    await feature.dblClick();
    expect(checkouts).toHaveBeenCalledTimes(2);
  });

  it("says how far the local branch of a remote one is behind and pulls it on request", async () => {
    const pulls = pullRequests();
    const { screen } = await renderBehind(pulls.routes);
    await screen.getByRole("treeitem", { name: "origin (1)" }).click();
    await screen
      .getByRole("treeitem", { name: "feature", exact: true })
      .last()
      .dblClick();

    await expect
      .element(screen.getByText("feature is 3 commits behind origin/feature"))
      .toBeVisible();
    await screen.getByRole("button", { name: "Pull" }).click();
    await expect.poll(() => pulls.pulled).toHaveBeenCalledWith("feature");
    pulls.finish();
  });

  it.each([
    ["its upstream changes", { behind: 3, upstream: "fork/feature" }],
    ["the count changes", { behind: 7 }],
    ["it is left", { behind: 3, checkedOut: "main" }],
  ])("stops offering to pull a branch once %s", async (_, next) => {
    const { screen, change } = await renderBehind();
    await screen.getByRole("treeitem", { name: "origin (1)" }).click();
    await screen
      .getByRole("treeitem", { name: "feature", exact: true })
      .last()
      .dblClick();
    const offer = screen.getByText(
      "feature is 3 commits behind origin/feature",
    );
    await expect.element(offer).toBeVisible();

    change(next);

    await expect.element(offer).not.toBeInTheDocument();
  });

  it("says why a double-clicked branch is not checked out during a merge", async () => {
    const { screen, checkouts } = await renderSidebar({
      routes: [
        respond(RepositoryOperationsApi.read, async () =>
          repositoryOperation({ kind: "merge", phase: "conflicts" }),
        ),
      ],
    });
    const feature = screen.getByRole("treeitem", { name: "feature" });
    await feature.click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: /^Checkout/ }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    await feature.dblClick();

    await expect.element(screen.getByText("Merge in progress")).toBeVisible();
    expect(checkouts).not.toHaveBeenCalled();
  });

  it("shows the rows of the last section opened at the end of a scrolled list", async () => {
    const { screen } = await renderSidebar({
      refs: { ...refs(), remoteBranches: remoteBranches(30) },
    });
    const tree = screen.getByRole("tree", { name: "Branches" });
    await tree.getByRole("treeitem", { name: "origin (30)" }).click();
    await userEvent.wheel(tree, { delta: { y: 4_000 } });
    await expect
      .element(tree.getByRole("treeitem", { name: "remote-29" }))
      .toBeInViewport({ ratio: 1 });

    await tree.getByRole("treeitem", { name: "Tags (1)" }).click();

    await expect
      .element(tree.getByRole("treeitem", { name: "v1.0.0" }))
      .toBeInViewport({ ratio: 1 });
  });
});

function activeDescendant(tree: Element) {
  return tree.getAttribute("aria-activedescendant") ?? "";
}

function signedTag() {
  return [
    respond(RepositoryTagsApi.annotation, async ({ name }) =>
      tagAnnotation({ name, signed: true }),
    ),
    respond(SignatureVerificationApi.verify, async () => verifiedSignature()),
  ];
}

function pullRequests() {
  const pulled = vi.fn<(branch: string) => void>();
  let finish = () => {};
  const status = fetchStatus();
  return {
    pulled,
    finish: () => finish(),
    routes: [
      respond(RepositoryPullApi.fetchStatus, async () => status),
      respond(RepositoryPullApi.fetch, async () => status),
      respond(RepositoryPullApi.pull, async (command) => {
        pulled(command.branch);
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return { outcome: "FastForwarded" as const, stashKept: false };
      }),
    ],
  };
}

async function renderBehind(routes: readonly FakeRoute[] = []) {
  const state = (next: {
    readonly behind: number;
    readonly upstream?: string;
    readonly checkedOut?: string;
  }): RepositoryRefs => {
    const current = refs();
    return {
      ...current,
      branches: current.branches.map((branch) =>
        branch.name === "feature"
          ? {
              ...branch,
              upstream: upstream(next.upstream ?? "origin/feature", {
                behind: next.behind,
              }),
            }
          : branch,
      ),
      remoteBranches: [{ name: "feature", remote: "origin" }],
      worktrees: current.worktrees.map((shown) =>
        shown.path === mainPath && next.checkedOut !== undefined
          ? worktree(mainPath, next.checkedOut)
          : shown,
      ),
    };
  };
  const rendered = await renderSidebar({
    refs: state({ behind: 3 }),
    routes: [
      ...routes,
      respond(RepositoryRefsApi.checkout, async ({ worktreePath }) => {
        rendered.answerRefs(state({ behind: 3, checkedOut: "feature" }));
        return {
          head: { branch: "feature", commit: commitId },
          stash: "none" as const,
          behind: 3,
          worktreePath,
        };
      }),
    ],
  });
  return {
    screen: rendered.screen,
    change: (next: Parameters<typeof state>[0]) =>
      rendered.publish(state({ checkedOut: "feature", ...next })),
  };
}

function Offers() {
  const { refs } = useScopedRepositoryRefs();
  const stashes = useStashList(useRepositoryScope());
  useOffersThatStillApply(refs && { refs, worktreePath: mainPath, stashes });
  return null;
}

async function renderSidebar({
  environmentId = crypto.randomUUID(),
  refs: initial = refs(),
  routes = [],
  removableHistoryRefKeys = new Set(),
  selectedHistoryRefKeys = new Set(),
  stash = "none",
  switchWorktree,
}: {
  readonly environmentId?: string;
  readonly refs?: RepositoryRefs;
  readonly routes?: readonly FakeRoute[];
  readonly removableHistoryRefKeys?: ReadonlySet<string>;
  readonly selectedHistoryRefKeys?: ReadonlySet<string>;
  readonly stash?: RepositoryCheckedOut["stash"];
  readonly switchWorktree?: (worktreePath: string) => void;
} = {}) {
  let current = initial;
  const changes = testChanges();
  const checkouts = vi.fn<(target: RevisionTarget) => void>();
  const onToggleHistoryRef = vi.fn<(target: RepositoryRefTarget) => void>();
  const onShowTip = vi.fn<(oid: string) => void>();
  const checkout = respond(
    RepositoryRefsApi.checkout,
    async (command: CheckoutRepositoryRef): Promise<RepositoryCheckedOut> => {
      checkouts(command.target);
      return {
        head: { branch: revisionName(command.target), commit: commitId },
        stash,
        worktreePath: command.worktreePath,
      };
    },
  );
  const screen = await render(
    <RepositoryScopeProvider
      scope={repositoryScope({
        repositoryId,
        worktreePath: mainPath,
        ...(switchWorktree === undefined ? {} : { switchWorktree }),
      })}
    >
      <Offers />
      <div style={{ height: 480, width: 320 }}>
        <BranchesSidebarFixture
          onShowTip={onShowTip}
          onToggleHistoryRef={onToggleHistoryRef}
          removableHistoryRefKeys={removableHistoryRefKeys}
          selectedHistoryRefKeys={selectedHistoryRefKeys}
        />
      </div>
    </RepositoryScopeProvider>,
    {
      environment: {
        environmentId,
        requests: fakeRequests(
          ...routes,
          idleOperation,
          respond(RepositoryRefsApi.read, async () => current),
          checkout,
        ),
      },
      notifications: { currentRepositoryId: repositoryId },
      queryClient: changes.queryClient,
    },
  );
  return {
    screen,
    checkouts,
    onShowTip,
    onToggleHistoryRef,
    answerRefs: (next: RepositoryRefs) => {
      current = next;
    },
    publish: (next: RepositoryRefs) => {
      current = next;
      changes.publish([repositoryId], "Refs");
    },
  };
}

function refs(): RepositoryRefs {
  return repositoryRefs({
    branches: [
      { name: "main", worktreePath: mainPath },
      { name: "feature" },
      { name: "topic", worktreePath: topicPath },
    ],
    remoteBranches: [{ name: "release", remote: "origin" }],
    tags: [{ name: "v1.0.0" }],
    worktrees: mainAndTopicWorktrees(),
  });
}

function remoteBranches(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    name: `remote-${String(index).padStart(2, "0")}`,
    remote: "origin",
    target: commitId,
  }));
}

function nestedRefs(): RepositoryRefs {
  const current = refs();
  return {
    ...current,
    branches: [
      ...current.branches.filter((branch) => branch.name !== "feature"),
      { name: "feature/zeta" },
      { name: "feature/api/zeta" },
      { name: "feature/api/alpha" },
      { name: "bugfix/login" },
    ],
  };
}

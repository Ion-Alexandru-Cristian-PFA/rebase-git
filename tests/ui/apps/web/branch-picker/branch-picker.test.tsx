import { type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type CreateRepositoryBranch,
  RepositoryBranchesApi,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  type RepositoryCheckedOut,
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  NewBranchWorktreeApi,
  RepositoryWorktreesApi,
  SwitchToNewBranchApi,
  type WorktreeStart,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  type FakeRoute,
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  branchScenarioRefs,
  commitId,
  conflictedRebase,
  mainPath,
  repositoryOperation,
  repositoryRefs,
  repositoryScope,
  topicPath,
  worktree,
} from "#tests-support/fixtures.ts";
import {
  type FakeRepositoryHistory,
  fakeRepositoryHistory,
  historyOid,
  linearHistory,
} from "#tests-support/history.ts";
import { render } from "#tests-support/render.tsx";
import { BranchPicker } from "#web/features/branch-picker/branch-picker.tsx";
import { PickerList } from "#web/features/branch-picker/picker-list.tsx";
import { useCommands } from "#web/features/commands/commands.ts";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import {
  refTargetName,
  revisionName,
} from "#web/features/refs/repository-refs.ts";
import { createEnvironmentQueryClient } from "#web/platform/query/environment-query.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

describe("branch picker", () => {
  it("merges the branch chosen after the merge command, without checking it out", async () => {
    const f = await fixture();

    await f.search.fill(">merge");
    await userEvent.keyboard("{Enter}");
    const source = page.getByRole("combobox", { name: "Merge into main" });
    await expect.element(source).toHaveFocus();
    await expect.element(source).toHaveValue("");
    await source.fill("feature");
    await userEvent.keyboard("{Enter}");

    expect(f.merged).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ _tag: "LocalBranch" }),
    );
    expect(f.checkedOut).not.toHaveBeenCalled();
    await expect.element(source).not.toBeInTheDocument();
  });

  it("merges the remote branch when its full name is chosen", async () => {
    const f = await fixture();

    await f.search.fill(">merge");
    await userEvent.keyboard("{Enter}");
    await page
      .getByRole("combobox", { name: "Merge into main" })
      .fill("origin/feature");
    await userEvent.keyboard("{Enter}");

    expect(f.merged).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ _tag: "RemoteBranch", remote: "origin" }),
    );
  });

  it("compares with the branch chosen after the compare command", async () => {
    const f = await fixture();

    await f.search.fill(">compare");
    await userEvent.keyboard("{Enter}");
    await page
      .getByRole("combobox", { name: "Compare main with" })
      .fill("feature");
    await userEvent.keyboard("{Enter}");

    expect(f.compared).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ _tag: "LocalBranch" }),
    );
    expect(f.checkedOut).not.toHaveBeenCalled();
  });

  it("starts on the branch that was checked out before", async () => {
    localStorage.setItem(
      `rebase:recent-branches:v1:${mainPath}`,
      JSON.stringify(["topic"]),
    );
    await fixture();

    await expect
      .element(page.getByRole("option", { name: /^topic/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("keeps pointing at the same branch when another one appears above it", async () => {
    const run = vi.fn<(name: string) => void>();
    const list = (...names: readonly string[]) => (
      <PickerList
        field="branches"
        label="Branches"
        notes={[]}
        onQuery={vi.fn()}
        options={names.map((name) => ({
          id: name,
          content: name,
          disabled: false,
          run: () => run(name),
        }))}
        query=""
        start={0}
        width="16rem"
      />
    );
    const screen = await render(list("topic", "feature"));
    await expect
      .element(page.getByRole("option", { name: "topic" }))
      .toHaveAttribute("aria-selected", "true");

    await screen.rerender(list("newest", "topic", "feature"));
    await page.getByRole("combobox").click();
    await userEvent.keyboard("{Enter}");

    expect(run).toHaveBeenCalledExactlyOnceWith("topic");

    await screen.rerender(list("newest", "feature"));
    await page.getByRole("combobox").click();
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledOnce();
  });

  it("gives a branch name on two lines its full height", async () => {
    const name = "feature/".repeat(12);
    await render(
      <PickerList
        field="branches"
        label="Branches"
        notes={[]}
        onQuery={vi.fn()}
        options={[
          {
            id: name,
            content: <span className="wrap-anywhere">{name}</span>,
            disabled: false,
            run: vi.fn(),
          },
        ]}
        query=""
        start={0}
        width="16rem"
      />,
    );

    const list = page.getByRole("listbox").element();
    expect(list.scrollHeight).toBeGreaterThan(28);
    expect(list.clientHeight).toBe(list.scrollHeight);
  });

  it("pages past a long run of branches that can't be chosen, and not around the ends", async () => {
    await render(
      <PickerList
        field="branches"
        label="Branches"
        notes={[]}
        onQuery={vi.fn()}
        options={Array.from({ length: 30 }, (_, index) => ({
          id: `branch-${index}`,
          content: `branch-${index}`,
          disabled: index > 0 && index < 15,
          run: vi.fn(),
        }))}
        query=""
        start={0}
        width="16rem"
      />,
    );
    const option = (index: number) =>
      page.getByRole("option", { name: `branch-${index}`, exact: true });

    await userEvent.keyboard("{PageDown}");
    await expect.element(option(15)).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{PageDown}{PageDown}{PageDown}");
    await expect.element(option(29)).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{PageUp}{PageUp}{PageUp}");
    await expect.element(option(0)).toHaveAttribute("aria-selected", "true");
  });

  it("shows a chosen option that was scrolled away before running it", async () => {
    const run = vi.fn<(name: string) => void>();
    await render(
      <PickerList
        field="branches"
        label="Branches"
        notes={[]}
        onQuery={vi.fn()}
        options={Array.from({ length: 80 }, (_, index) => ({
          id: `branch-${index}`,
          content: `branch-${index}`,
          disabled: false,
          run: () => run(`branch-${index}`),
        }))}
        query=""
        start={0}
        width="16rem"
      />,
    );
    const first = page.getByRole("option", { name: "branch-0", exact: true });
    await expect.element(first).toBeInViewport();
    page.getByRole("listbox", { name: "Branches" }).element().scrollTop = 1_000;
    await expect.element(first).not.toBeInViewport();

    await userEvent.keyboard("{Enter}");
    await expect.element(first).toBeInViewport();
    expect(run).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledExactlyOnceWith("branch-0");
  });

  it("creates a branch from the typed name only after a second Enter and checks it out", async () => {
    const f = await fixture();

    await f.search.fill("fix login page");
    const create = page.getByRole("option", {
      name: "Create fix-login-page from main",
    });
    await expect.element(create).toHaveAttribute("aria-selected", "false");
    await userEvent.keyboard("{Enter}");
    await expect.element(create).toHaveAttribute("aria-selected", "true");
    expect(f.created).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => f.created)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          name: "fix-login-page",
          startPoint: commitId,
        }),
      );
    await expect
      .poll(() => f.checkedOut)
      .toHaveBeenCalledWith("fix-login-page");
  });

  it("looks up what merging each shown branch would do", async () => {
    const f = await fixture();

    await f.search.fill("merge");
    await page.getByRole("option", { name: "Merge into main…" }).click();

    await expect.element(page.getByRole("option").nth(1)).toBeVisible();
    const shown = page.getByRole("option").elements().length;
    await expect
      .poll(
        () =>
          new Set(
            f.inspected.mock.calls.map(([target]) => JSON.stringify(target)),
          ).size,
      )
      .toBe(shown);
    expect(f.merged).not.toHaveBeenCalled();
  });

  it("shows a branch that moved while the list was open before merging it", async () => {
    const topicAt = (target: string) =>
      repositoryRefs({
        branches: [
          { name: "main", target: commitId, worktreePath: mainPath },
          { name: "topic", target },
        ],
        worktrees: branchScenarioRefs().worktrees,
      });
    const f = await fixture({ refs: topicAt("b".repeat(40)) });
    await f.search.fill("merge");
    await page.getByRole("option", { name: "Merge into main…" }).click();
    const topic = page.getByRole("option", { name: /^topic/ });
    await expect.element(topic).toBeVisible();

    await f.refsBecome(topicAt("c".repeat(40)));
    await topic.click();

    await expect.element(topic).toMatchTextContent(/Now at cccccccc/);
    expect(f.merged).not.toHaveBeenCalled();
    await topic.click();
    expect(f.merged).toHaveBeenCalledTimes(1);
  });

  it("names the branch checked out meanwhile before merging into it", async () => {
    const on = (branch: string) =>
      repositoryRefs({
        branches: [
          { name: "main", target: commitId },
          { name: "release", target: commitId },
          { name: "topic", target: commitId },
        ],
        worktrees: [worktree(mainPath, branch)],
      });
    const f = await fixture({ refs: on("main") });
    await f.search.fill("merge");
    await page.getByRole("option", { name: "Merge into main…" }).click();
    const topic = page.getByRole("option", { name: /^topic/ });
    await expect.element(topic).toBeVisible();

    await f.refsBecome(on("release"));
    await expect
      .element(page.getByRole("combobox", { name: "Merge into release" }))
      .toHaveFocus();
    await topic.click();

    await expect
      .element(topic)
      .toMatchTextContent(/release is now checked out/);
    expect(f.merged).not.toHaveBeenCalled();
    await expect.element(page.getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(f.merged).toHaveBeenCalledTimes(1);
  });

  it("asks again when a branch left the worktree it would have opened", async () => {
    const f = await fixture();
    const topic = page.getByRole("option", { name: /^topic/ });
    await expect.element(topic).toBeVisible();
    const refs = branchScenarioRefs();

    await f.refsBecome({
      ...refs,
      branches: refs.branches.map(({ name, upstream }) => ({
        name,
        ...(upstream === undefined ? {} : { upstream }),
        ...(name === "main" ? { worktreePath: mainPath } : {}),
      })),
    });
    await topic.click();

    await expect.element(topic).toMatchTextContent(/No longer in a worktree/);
    expect(f.checkedOut).not.toHaveBeenCalled();
    await topic.click();
    expect(f.checkedOut).toHaveBeenCalledWith("topic");
  });

  it("asks again when a branch moved to a worktree whose folder has the same name", async () => {
    const at = (path: string) =>
      repositoryRefs({
        branches: [
          { name: "main", target: commitId, worktreePath: mainPath },
          { name: "topic", target: commitId, worktreePath: path },
        ],
        worktrees: [worktree(mainPath, "main"), worktree(path, "topic")],
      });
    const f = await fixture({ refs: at("/client-a/review") });
    const topic = page.getByRole("option", { name: /^topic/ });
    await expect.element(topic).toBeVisible();

    await f.refsBecome(at("/client-b/review"));
    await topic.click();

    await expect
      .element(topic)
      .toMatchTextContent(/Now opens client-b\/review/);
  });

  it("offers the matching command when no branch has the typed name", async () => {
    const f = await fixture();

    await f.search.fill("merge");
    await page.getByRole("option", { name: "Merge into main…" }).click();

    await expect
      .element(page.getByRole("combobox", { name: "Merge into main" }))
      .toHaveFocus();
  });

  it("creates the typed branch before it offers a command with that name", async () => {
    const push = vi.fn<() => void>();
    function Commands() {
      useCommands("sync", () => [
        { id: "push", label: "Push", enabled: true, run: push },
      ]);
      return null;
    }
    await render(<Commands />);
    const f = await fixture();

    await f.search.fill("push");
    await expect
      .element(page.getByRole("option").first())
      .toMatchTextContent(/^Create push/);
    await userEvent.keyboard("{Enter}{Enter}");

    await expect.element(f.search).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("goes from commands to branches with the branch shortcut and closes on the second press", async () => {
    const f = await fixture();
    await f.search.fill(">");
    await expect
      .element(page.getByRole("dialog", { name: "Commands" }))
      .toBeVisible();

    await userEvent.keyboard("{Control>}k{/Control}");

    await expect
      .element(page.getByRole("dialog", { name: "Branches" }))
      .toBeVisible();
    await expect.element(f.search).toHaveValue("");
    await userEvent.keyboard("{Control>}k{/Control}");
    await expect.element(f.search).not.toBeInTheDocument();
  });

  it("asks again when a command changed while the list was open, and only on a plain Enter", async () => {
    const run = vi.fn<() => void>();
    let label = "Discard 1 file";
    let target = "first";
    function Discard() {
      useCommands("stage", () => [
        { id: "discard", label, enabled: true, target, run },
      ]);
      return null;
    }
    await render(<Discard />);
    const f = await fixture();
    await f.search.fill(">discard");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    label = "Discard 9 files";
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("option", { name: "Discard 9 files" }))
      .toBeVisible();
    target = "second";
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Just changed")).toBeVisible();
    expect(run).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledOnce();
  });

  it("asks again when a command that was busy comes back for another branch", async () => {
    const run = vi.fn<() => void>();
    function Sync({
      busy,
      target,
    }: {
      readonly busy: boolean;
      readonly target: string;
    }) {
      useCommands("sync", () => [
        { id: "push", label: "Push", enabled: !busy, target, run },
      ]);
      return null;
    }
    const sync = await render(<Sync busy target="main" />);
    const f = await fixture();
    await f.search.fill(">push");
    const option = page.getByRole("option", { name: /^Push/ });
    await expect.element(option).toBeDisabled();

    await sync.rerender(<Sync busy={false} target="topic" />);
    await expect.element(option).toBeEnabled();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Just changed")).toBeVisible();
    expect(run).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledOnce();
  });

  it("frees a listed command as soon as it can run", async () => {
    const run = vi.fn<() => void>();
    function Sync({ busy }: { readonly busy: boolean }) {
      useCommands("sync", () => [
        {
          id: "fetch",
          label: "Fetch",
          enabled: !busy,
          ...(busy ? { reason: "In progress" } : {}),
          run,
        },
      ]);
      return null;
    }
    const sync = await render(<Sync busy />);
    const f = await fixture();
    await f.search.fill(">fetch");
    const option = page.getByRole("option", { name: /^Fetch/ });
    await expect.element(option).toBeDisabled();

    await sync.rerender(<Sync busy={false} />);

    await expect.element(option).toBeEnabled();
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledOnce();
  });

  it("runs a command that only contains the typed word after it was highlighted", async () => {
    const run = vi.fn<(id: string) => void>();
    const command = (id: string, label: string) => ({
      id,
      label,
      enabled: true,
      run: () => run(id),
    });
    function Commands() {
      useCommands("commit", () => [command("commit", "Stash staged")]);
      useCommands("stage", () => [
        command("unstage", "Unstage 5 files"),
        command("discard", "Discard all 2 unstaged files"),
      ]);
      return null;
    }
    await render(<Commands />);
    const f = await fixture();

    await f.search.fill(">stage");
    await userEvent.keyboard("{Enter}");
    expect(run).not.toHaveBeenCalled();
    await expect
      .element(page.getByRole("option", { name: "Stash staged" }))
      .toHaveAttribute("aria-selected", "true");

    await page.getByRole("combobox").fill(">unstage");
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledExactlyOnceWith("unstage");
  });

  it("runs a command that deletes work only after its whole first word", async () => {
    const run = vi.fn<() => void>();
    function Commands() {
      useCommands("stage", () => [
        {
          id: "discard",
          label: "Discard all 2 unstaged files",
          enabled: true,
          danger: true,
          run,
        },
      ]);
      return null;
    }
    await render(<Commands />);
    const f = await fixture();

    await f.search.fill("discard");
    await expect.element(page.getByRole("option")).toHaveLength(1);
    await f.search.fill(">dis");
    await userEvent.keyboard("{Enter}");
    expect(run).not.toHaveBeenCalled();

    await page.getByRole("combobox").fill(">discard");
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledOnce();
  });

  it("reaches options still being checked with the keyboard but doesn't run them", async () => {
    const run = vi.fn<() => void>();
    const inspected = vi.fn<(index: number) => void>();
    await render(
      <PickerList
        field="Rebase main onto"
        label="Branches"
        notes={[]}
        onQuery={() => {}}
        options={Array.from({ length: 40 }, (_, index) => ({
          id: `branch-${index}`,
          content: `branch-${index}`,
          disabled: true,
          pending: true,
          inspect: () => inspected(index),
          run,
        }))}
        query=""
        start={-1}
        width="20rem"
      />,
    );
    const last = page.getByRole("option", { name: "branch-39" });
    expect(inspected).not.toHaveBeenCalledWith(39);

    await userEvent.keyboard("{ArrowUp}");

    await expect.element(last).toHaveAttribute("aria-selected", "true");
    expect(inspected).toHaveBeenCalledWith(39);
    await userEvent.keyboard("{Enter}");
    expect(run).not.toHaveBeenCalled();
  });

  it("points at a branch to switch to, not at the current one, while searching", async () => {
    const f = await fixture();

    await f.search.fill("a");

    await expect
      .element(page.getByRole("option", { name: /^main/ }))
      .toHaveAttribute("aria-selected", "false");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => f.checkedOut).toHaveBeenCalledWith("feature");
  });

  it("points at the current branch when the full name of its remote branch is typed", async () => {
    const f = await fixture({
      refs: repositoryRefs({
        branches: [{ name: "main", worktreePath: mainPath }],
        remoteBranches: ["main", "main-next"].map((name) => ({
          remote: "origin",
          name,
          target: commitId,
        })),
        worktrees: [worktree(mainPath, "main")],
      }),
    });

    await f.search.fill("origin/main");

    await expect
      .element(page.getByRole("option", { name: /^main/ }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    await expect.element(f.search).not.toBeInTheDocument();
    expect(f.checkedOut).not.toHaveBeenCalledWith("main-next");
  });

  it("lists the current branch, the ones used last, then the latest committed ones, and names that start with the search first", async () => {
    localStorage.setItem(
      `rebase:recent-branches:v1:${mainPath}`,
      JSON.stringify(["main", "alpha"]),
    );
    const commits = linearHistory(4);
    const branch = (name: string, commit: number) => ({
      name,
      target: historyOid(commit),
    });
    await fixture({
      history: fakeRepositoryHistory({ commits }),
      refs: repositoryRefs({
        branches: [
          branch("alpha", 3),
          { ...branch("main", 2), worktreePath: mainPath },
          branch("newest", 0),
          branch("older", 1),
        ],
        worktrees: [worktree(mainPath, "main")],
      }),
    });

    await expect
      .poll(() =>
        page
          .getByRole("option")
          .elements()
          .map(
            (option) =>
              option.textContent?.match(/main|alpha|newest|older/)?.[0],
          ),
      )
      .toEqual(["main", "alpha", "newest", "older"]);

    await page.getByRole("combobox").fill("a");

    await expect
      .poll(() =>
        page
          .getByRole("option")
          .elements()
          .slice(0, 2)
          .map((option) => option.textContent?.match(/main|alpha/)?.[0]),
      )
      .toEqual(["alpha", "main"]);
  });

  it("explains a name Git would refuse and creates nothing", async () => {
    const f = await fixture();

    await f.search.fill("fix..login");

    await expect.element(page.getByRole("status")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(f.search).toBeVisible();
    expect(f.created).not.toHaveBeenCalled();
  });

  it("opens the worktree of a branch that is checked out there", async () => {
    const f = await fixture();

    await f.search.fill("topic");
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => f.switched).toHaveBeenCalledWith(topicPath);
    await expect.element(f.search).not.toBeInTheDocument();
  });

  it("leaves another worktree on its branch and checks out in the main one", async () => {
    const f = await fixture({
      worktreePath: topicPath,
      shown: "branch topic",
    });

    await f.search.fill("feature");
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => f.checkedOutIn)
      .toHaveBeenCalledExactlyOnceWith(mainPath);
    expect(f.switched.mock.calls).toEqual([[mainPath]]);
  });

  it("opens a branch in its own worktree on Ctrl+Enter", async () => {
    const f = await fixture();

    await f.search.fill("feature");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect.poll(() => f.switched).toHaveBeenCalledWith("/trees/feature");
    expect(f.worktreesCreated.mock.calls).toEqual([
      [{ _tag: "Branch", name: "feature" }],
    ]);
    expect(f.checkedOut).not.toHaveBeenCalled();
  });

  it("creates a branch in its own worktree from the button on its row", async () => {
    const f = await fixture();

    await f.search.fill("hotfix");
    await userEvent.keyboard("{ArrowDown}");
    await page.getByText("Create worktree").click();

    await expect.poll(() => f.switched).toHaveBeenCalledWith("/trees/hotfix");
    expect(f.worktreesCreated.mock.calls).toEqual([
      [{ _tag: "NewBranch", name: "hotfix", startPoint: commitId }],
    ]);
    expect(f.created).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "creates a branch without switching when the settings say so (in a worktree: %s)",
    async (inWorktree) => {
      const f = await fixture({ inWorktree, follow: false });

      await f.search.fill("hotfix");
      await userEvent.keyboard("{ArrowDown}{Enter}");

      await expect
        .poll(() => (inWorktree ? f.worktreesCreated : f.created))
        .toHaveBeenCalledOnce();
      expect(inWorktree ? f.created : f.worktreesCreated).not.toBeCalled();
      await expect.element(f.search).not.toBeInTheDocument();
      expect(f.checkedOut).not.toHaveBeenCalled();
      expect(f.switched).not.toHaveBeenCalled();
    },
  );

  it.each(["stops", "is down after a reload"] as const)(
    "switches worktrees but checks nothing out when the server %s",
    async (server) => {
      const f = await fixture({
        refs: {
          ...branchScenarioRefs(),
          remoteBranches: [{ name: "release", remote: "origin" }],
        },
        server,
      });

      await expect
        .element(page.getByRole("option", { name: "origin/release" }))
        .toBeDisabled();
      await expect
        .element(page.getByText("Reconnect to switch branches."))
        .toBeVisible();
      await f.search.fill("release");
      await userEvent.keyboard("{Enter}");
      await expect.element(f.search).toBeVisible();
      await f.search.fill("topic");
      await userEvent.keyboard("{Enter}");

      await expect.poll(() => f.switched).toHaveBeenCalledWith(topicPath);
      expect(f.checkedOut).not.toHaveBeenCalled();
    },
  );

  it("offers a fork's branch when the local one follows another remote", async () => {
    const f = await fixture({
      refs: {
        ...branchScenarioRefs(),
        remoteBranches: [
          { name: "main", remote: "origin" },
          { name: "main", remote: "fork" },
        ],
      },
    });
    const options = page.getByRole("option");

    await f.search.fill("main");

    await expect.element(options.nth(1)).toMatchTextContent("fork/main");
    await expect
      .element(options.filter({ hasText: "origin/main" }))
      .not.toBeInTheDocument();
  });

  it("offers the local branch, not a new one, for the name of the remote branch it follows", async () => {
    const f = await fixture();

    await f.search.fill("origin/feature");

    await expect
      .element(page.getByRole("option", { name: "feature", exact: true }))
      .toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => f.checkedOut)
      .toHaveBeenCalledWith("origin/feature");
    expect(f.created).not.toHaveBeenCalled();
  });

  it("asks for a first commit instead of offering a branch in an empty repository", async () => {
    const f = await fixture({
      refs: repositoryRefs({
        worktrees: [
          {
            head: { branch: "main", commit: "0".repeat(40) },
            main: true,
            path: mainPath,
          },
        ],
      }),
    });

    await f.search.fill("develop");

    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("No commits yet.");
    await expect.element(page.getByRole("option")).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect.element(f.search).toHaveValue("develop");
    expect(f.created).not.toHaveBeenCalled();
  });

  it("creates nothing it cannot check out during a merge but still opens another worktree", async () => {
    const f = await fixture({
      operation: respond(RepositoryOperationsApi.read, async () =>
        repositoryOperation({ kind: "merge", phase: "conflicts" }),
      ),
    });
    await expect
      .element(page.getByRole("status"))
      .toMatchTextContent("Merge in progress");

    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent(/^topic/);
    await f.search.fill("hotfix");
    await expect
      .element(page.getByRole("option", { name: "Create hotfix from main" }))
      .toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await f.search.fill("feature");
    await expect
      .element(page.getByRole("option", { name: "feature", exact: true }))
      .toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await f.search.fill("t");
    await expect
      .element(page.getByRole("option", { selected: true }))
      .toMatchTextContent(/^topic/);
    await f.search.fill("topic");
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => f.switched).toHaveBeenCalledWith(topicPath);
    expect(f.created).not.toHaveBeenCalled();
    expect(f.checkedOut).not.toHaveBeenCalled();
  });

  it("keeps naming the branch while it is being rebased", async () => {
    const refs = branchScenarioRefs();
    await fixture({
      refs: {
        ...refs,
        worktrees: refs.worktrees.map((worktree) =>
          worktree.main
            ? { ...worktree, head: { commit: commitId } }
            : worktree,
        ),
      },
      operation: respond(RepositoryOperationsApi.read, async () =>
        conflictedRebase({ branch: "main" }),
      ),
      shown: "Branch main, rebasing",
    });

    await expect
      .element(page.getByRole("option", { name: "main", exact: true }))
      .toHaveAttribute("aria-current", "true");
  });

  it("names the branch it is switching to and takes no other pick until it is there", async () => {
    const switching = Promise.withResolvers<void>();
    const f = await fixture({ switching: switching.promise });

    await f.search.fill("feature");
    await userEvent.keyboard("{Enter}");

    const trigger = page.getByRole("button", { name: "Switching to feature" });
    await expect.element(trigger).toMatchTextContent("feature");
    await expect.element(trigger).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(f.search).not.toBeInTheDocument();

    switching.resolve();
    await expect
      .element(page.getByRole("button", { name: /branch (main|feature)$/ }))
      .toHaveFocus();
    expect(f.checkedOut).toHaveBeenCalledTimes(1);
  });
});

function SwitchableScope({
  children,
  connected,
  onSwitch,
  worktreePath: initial,
}: {
  readonly children: ReactNode;
  readonly connected: boolean;
  readonly onSwitch: (path: string) => void;
  readonly worktreePath: string;
}) {
  const [worktreePath, setWorktreePath] = useState(initial);
  return (
    <RepositoryScopeProvider
      scope={repositoryScope({
        connected,
        worktreePath,
        switchWorktree: (path) => {
          onSwitch(path);
          setWorktreePath(path);
        },
      })}
    >
      {children}
    </RepositoryScopeProvider>
  );
}

async function fixture({
  refs = branchScenarioRefs(),
  operation = idleOperation,
  switching,
  server,
  shown = "Branch main",
  worktreePath = mainPath,
  history,
  inWorktree = false,
  follow = true,
}: {
  readonly inWorktree?: boolean;
  readonly follow?: boolean;
  readonly history?: FakeRepositoryHistory;
  readonly refs?: RepositoryRefs;
  readonly operation?: FakeRoute;
  readonly switching?: Promise<void>;
  readonly server?: "stops" | "is down after a reload";
  readonly shown?: string;
  readonly worktreePath?: string;
} = {}) {
  const created = vi.fn<(command: CreateRepositoryBranch) => void>();
  const checkedOut = vi.fn<(branch: string) => void>();
  const checkedOutIn = vi.fn<(worktreePath: string) => void>();
  const worktreesCreated = vi.fn<(start: WorktreeStart) => void>();
  const merged = vi.fn<MergeActions["inspect"]>();
  const inspected = vi.fn<MergeActions["inspect"]>();
  const compared = vi.fn<CompareActions["actionFor"]>();
  const switched = vi.fn<(path: string) => void>();
  const setting = (server: boolean) => ({ repository: null, server });
  const requests = fakeRequests(
    operation,
    respond(NewBranchWorktreeApi.readRepository, async () =>
      setting(inWorktree),
    ),
    respond(SwitchToNewBranchApi.readRepository, async () => setting(follow)),
    respond(RepositoryRefsApi.read, async () => shownRefs),
    respond(RepositoryBranchesApi.create, async (command) => {
      created(command);
      return { name: command.name, target: commitId };
    }),
    respond(
      RepositoryRefsApi.checkout,
      async ({ target, worktreePath }): Promise<RepositoryCheckedOut> => {
        checkedOutIn(worktreePath);
        checkedOut(
          target._tag === "Commit" ? target.oid : refTargetName(target),
        );
        await switching;
        return {
          head: { branch: revisionName(target), commit: commitId },
          stash: "none",
          worktreePath,
        };
      },
    ),
    respond(RepositoryWorktreesApi.create, async ({ start }) => {
      worktreesCreated(start);
      return { worktreePath: `/trees/${start.name}` };
    }),
  );
  let shownRefs = refs;
  const queryClient = createEnvironmentQueryClient();
  const environmentId = crypto.randomUUID();
  const renderPicker = (connected: boolean) =>
    render(
      <SwitchableScope
        connected={connected}
        onSwitch={switched}
        worktreePath={worktreePath}
      >
        <BranchPicker
          history={history}
          merge={{
            inspect: inspected,
            actionFor: (target) => ({
              id: "merge.merge",
              label: "Merge",
              enabled: true,
              run: () => merged(target),
            }),
          }}
          minWidth="16rem"
          rebase={{ actionFor: () => undefined, inspect: () => undefined }}
          compare={{
            actionFor: (target) => ({
              id: "compare",
              label: "Compare",
              enabled: true,
              run: () => compared(target),
            }),
          }}
          repositoryName="rebase-test"
        />
      </SwitchableScope>,
      { queryClient, environment: { environmentId, requests, connected } },
    );
  const screen = await renderPicker(true);
  const trigger = page.getByRole("button", { name: shown });
  await expect.element(trigger).toBeEnabled();
  if (server !== undefined) {
    await screen.unmount();
    if (server === "is down after a reload")
      for (const query of queryClient.getQueryCache().getAll())
        queryClient.setQueryData(query.queryKey, query.state.data, {
          updatedAt: 0,
        });
    await renderPicker(false);
  }
  await trigger.click();
  const search = page.getByRole("combobox", {
    name: "Find or create a branch",
  });
  await expect.element(search).toHaveFocus();
  const refsBecome = async (next: RepositoryRefs) => {
    shownRefs = next;
    await queryClient.invalidateQueries();
  };
  return {
    created,
    checkedOut,
    checkedOutIn,
    worktreesCreated,
    compared,
    inspected,
    merged,
    refsBecome,
    switched,
    search,
  };
}

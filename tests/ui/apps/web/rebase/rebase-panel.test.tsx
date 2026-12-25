import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  RepositoryOperationsApi,
  type StartOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  commitMessages,
  mainPath,
  remoteSyncRefs,
  repositoryChanges,
  repositoryOperation,
  repositoryRefs,
  repositoryScope,
  topicPath,
} from "#tests-support/fixtures.ts";
import {
  fakeRepositoryHistory,
  historyCommit,
  historyOid,
} from "#tests-support/history.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import { useOperation } from "#web/features/operation-recovery/use-operation.ts";
import {
  ReplacePlanConfirmation,
  useOpenPlan,
} from "#web/features/rebase/open-plan.tsx";
import { RebasePanel } from "#web/features/rebase/rebase-panel.tsx";
import type { RebasePlanTarget } from "#web/features/rebase/rebase-plan.ts";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { PanelFeatureContext } from "#web/features/workspace-panel/api.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { createWorkspacePanelStore } from "#web/features/workspace-panel/workspace-panel-store.ts";
import {
  RepositoryScopeProvider,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";
import { useStore } from "#web/platform/store/use-store.ts";

const main = historyOid(1);
const engine = historyOid(2);
const wip = historyOid(3);
const tests = historyOid(4);
const fixup = historyOid(5);

describe("interactive rebase tab", () => {
  it("edits the plan from the keyboard and starts the rebase with the squashed message", async () => {
    const f = await fixture();
    const plan = f.screen.getByRole("listbox", { name: "Plan" });
    await expect
      .element(plan.getByRole("option").first())
      .toMatchTextContent(/fixup.*fixup! Add tests/);
    await expect.element(plan).toHaveFocus();
    await expect
      .element(
        f.screen.getByRole("heading", {
          name: "Rebase topic onto main",
        }),
      )
      .toBeVisible();
    await plan
      .getByRole("option", { name: /wip/ })
      .getByRole("button", { name: "pick" })
      .click();
    await f.screen.getByRole("menuitem", { name: /Squash/ }).click();
    await expect
      .element(f.screen.getByLabelText("Message body"))
      .toHaveValue("Engine body\n\nwip");
    await plan.getByRole("option", { name: /^pick\s*Add tests/ }).click();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await plan.getByRole("option", { name: /wip/ }).click();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Control>}a{/Control}Add rules engine");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.element(plan).toHaveFocus();
    expect(f.started).not.toHaveBeenCalled();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect
      .poll(() => f.started)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          expectedHead: fixup,
          operation: {
            _tag: "Rebase",
            onto: { ref: "main", commit: main },
            stash: false,
            plan: [
              {
                commit: engine,
                action: "pick",
                message: "Add rules engine\n\nEngine body\n\nwip",
              },
              { commit: wip, action: "squash", message: null },
              { commit: fixup, action: "fixup", message: null },
              { commit: tests, action: "pick", message: null },
            ],
          },
        }),
      );
    expect(f.closed).toHaveBeenCalled();
  });

  it("offers to read the commits again when that failed", async () => {
    const f = await fixture(undefined, 0, undefined, () =>
      Promise.reject({ _tag: "Unavailable" }),
    );

    await expect
      .element(f.screen.getByText("Couldn't read the commits"))
      .toBeVisible();
    await expect
      .element(f.screen.getByRole("button", { name: "Retry" }))
      .toBeEnabled();
  });

  it("reorders a commit by dragging it and leaves the list focused", async () => {
    const f = await fixture();
    const plan = f.screen.getByRole("listbox", { name: "Plan" });
    const options = plan.getByRole("option");
    await expect.element(options.nth(2)).toMatchTextContent(/wip/);

    await userEvent.dragAndDrop(options.nth(2), options.nth(0));

    await expect.element(options.nth(0)).toMatchTextContent(/wip/);
    await expect.element(options.nth(2)).toMatchTextContent(/pick.*Add tests/);
    await expect.element(plan).toHaveFocus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await expect.element(options.nth(1)).toMatchTextContent(/wip/);
  });

  it("takes a plan change back from the row menu", async () => {
    const f = await fixture();
    const option = f.screen
      .getByRole("listbox", { name: "Plan" })
      .getByRole("option")
      .nth(1);
    const undo = f.screen.getByRole("menuitem", { name: /^Undo/ });
    await option.click({ button: "right" });
    await expect
      .element(f.screen.getByRole("menuitem", { name: /^Move up/ }))
      .toBeVisible();
    await expect.element(undo).not.toBeInTheDocument();
    await f.screen.getByRole("menuitem", { name: /^Drop/ }).click();
    await expect.element(option).toMatchTextContent(/^drop/);

    await option.click({ button: "right" });
    await undo.click();

    await expect.element(option).toMatchTextContent(/^pick/);
  });

  it("changes a range at once, takes the change back and closes the untouched plan without asking", async () => {
    const f = await fixture();
    const plan = f.screen.getByRole("listbox", { name: "Plan" });
    const options = plan.getByRole("option");
    await options.nth(1).click();
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}s");
    await expect.element(options.nth(1)).toMatchTextContent(/^squash/);
    await expect.element(options.nth(2)).toMatchTextContent(/^squash/);

    await options.nth(0).click();
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect.element(options.nth(1)).toMatchTextContent(/^pick/);
    await expect.element(options.nth(2)).toMatchTextContent(/^pick/);
    for (const [index, selected] of ["false", "true", "true"].entries())
      await expect
        .element(options.nth(index))
        .toHaveAttribute("aria-selected", selected);
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    await expect.element(options.nth(1)).toMatchTextContent(/^squash/);

    await userEvent.keyboard("{Control>}z{/Control}");
    await expect.element(options.nth(1)).toMatchTextContent(/^pick/);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => f.closed).toHaveBeenCalledOnce();
  });

  it("keeps a selected range when the mouse opens its actions or drags it", async () => {
    const f = await fixture();
    const plan = f.screen.getByRole("listbox", { name: "Plan" });
    const options = plan.getByRole("option");
    await options.nth(2).click();
    await options.nth(3).click({ modifiers: ["Shift"] });

    await options.nth(2).getByRole("button").click();
    await f.screen.getByRole("menuitem", { name: /Drop/ }).click();
    await expect.element(options.nth(2)).toMatchTextContent(/^drop.*wip/);
    await expect.element(options.nth(3)).toMatchTextContent(/^drop.*engine/i);

    await userEvent.dragAndDrop(options.nth(3), options.nth(0));
    await expect.element(options.nth(0)).toMatchTextContent(/^drop.*wip/);
    await expect.element(options.nth(1)).toMatchTextContent(/^drop.*engine/i);

    await options.nth(0).click();
    await expect
      .element(options.nth(1))
      .toHaveAttribute("aria-selected", "false");
  });

  it("dismisses the menu before the untouched plan even if focus is still on the row", async () => {
    const f = await fixture();
    const row = f.screen.getByRole("option", { name: /wip/ });
    await expect.element(row).toBeVisible();
    const trigger = row.element();
    await row.click({ button: "right" });
    const menu = f.screen.getByRole("menu");
    await expect.element(menu).toBeVisible();
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await expect.element(menu).not.toBeInTheDocument();
    expect(f.closed).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(f.closed).toHaveBeenCalledOnce();
  });

  it("asks before Escape in the list drops an edited plan", async () => {
    const f = await fixture();
    const row = f.screen.getByRole("option", { name: /wip/ });
    await row.click({ button: "right" });
    await f.screen.getByRole("menuitem", { name: /Drop/ }).click();
    await expect.element(f.screen.getByRole("listbox")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(f.screen.getByRole("button", { name: "Discard" }))
      .toBeVisible();
    await expect.element(row).toMatchTextContent(/^drop/);
    expect(f.closed).not.toHaveBeenCalled();
  });

  it("asks before another rebase replaces an edited plan", async () => {
    const scope = workspacePanelScope();
    const edited: RebasePlanTarget = {
      id: crypto.randomUUID(),
      head: { branch: "topic", commit: fixup },
      ref: null,
      commit: wip,
      from: true,
      draft: {
        onto: engine,
        rows: [{ commit: wip, action: "drop", subject: "wip", merge: false }],
        edits: {},
      },
    };
    saveWorkspacePanel(scope, {
      tabs: ["rebase"],
      active: "rebase",
      open: true,
      inputs: { rebase: edited },
    });
    function Plans() {
      const plan = useOpenPlan();
      const { state } = useWorkspacePanel();
      const head = useActiveHead();
      return (
        <>
          <button
            type="button"
            disabled={head === undefined}
            onClick={() => plan.open({ ref: null, commit: tests, from: true })}
          >
            Rebase from tests
          </button>
          <output>{JSON.stringify(state.inputs?.rebase)}</output>
          <ReplacePlanConfirmation plan={plan} />
        </>
      );
    }
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <TestWorkspacePanel scope={scope}>
          <Plans />
        </TestWorkspacePanel>
      </RepositoryScopeProvider>,
      {
        environment: {
          requests: fakeRequests(
            respond(RepositoryRefsApi.read, async () => remoteSyncRefs("main")),
          ),
        },
      },
    );
    const input = page.getByRole("status");
    const question = page.getByRole("alertdialog", {
      name: "Discard this plan?",
    });
    const other = page.getByRole("button", { name: "Rebase from tests" });
    await other.click();
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect.element(input).toHaveTextContent(JSON.stringify(edited));
    await other.click();
    await question.getByRole("button", { name: "Discard" }).click();
    await expect
      .poll(() => JSON.parse(input.element().textContent ?? "{}"))
      .toMatchObject({
        head: { branch: "main" },
        ref: null,
        commit: tests,
        from: true,
      });
    await expect.element(question).not.toBeInTheDocument();
  });

  it("asks before Cancel drops an edited plan", async () => {
    const f = await fixture();
    await f.screen.getByRole("option", { name: /wip/ }).click();
    await userEvent.keyboard("d");
    const cancel = f.screen.getByRole("button", { name: "Cancel" });
    const question = f.screen.getByRole("alertdialog", {
      name: "Discard this plan?",
    });

    await cancel.click();
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect.element(question).not.toBeInTheDocument();
    expect(f.closed).not.toHaveBeenCalled();
    await cancel.click();
    await expect.element(question).toBeVisible();
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect.element(question).toBeVisible();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await question.getByRole("button", { name: "Discard" }).click();
    expect(f.started).not.toHaveBeenCalled();

    expect(f.closed).toHaveBeenCalledOnce();
  });

  it("restores edited rows and messages but only allows review when history changes", async () => {
    const key = crypto.randomUUID();
    const original = await fixture(repositoryOperation(), 0, key);
    await original.screen.getByRole("option", { name: /wip/ }).click();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}s");
    await original.screen.getByLabelText("Message subject").fill("Combined");
    await original.screen.getByLabelText("Message body").fill("Details");
    await original.screen.unmount();

    const restored = await fixture(repositoryOperation(), 0, key);
    const options = restored.screen.getByRole("option");
    await expect.element(options.nth(1)).toMatchTextContent(/squash.*wip/);
    await options.nth(1).click();
    await expect
      .element(restored.screen.getByLabelText("Message subject"))
      .toHaveValue("Combined");
    await expect
      .element(restored.screen.getByLabelText("Message body"))
      .toHaveValue("Details");
    await expect
      .element(restored.screen.getByRole("button", { name: "Start rebase" }))
      .toBeEnabled();
    await restored.screen.unmount();

    const stale = await fixture(repositoryOperation(), 1, key);
    await expect
      .element(stale.screen.getByRole("alert"))
      .toMatchTextContent(/HEAD changed/);
    await stale.screen.getByRole("option", { name: /Combined/ }).click();
    await userEvent.keyboard("d{Control>}{Enter}{/Control}");
    await expect
      .element(stale.screen.getByLabelText("Message body"))
      .toHaveAttribute("readonly");
    await expect
      .element(stale.screen.getByRole("button", { name: "Start rebase" }))
      .toBeDisabled();
    expect(stale.started).not.toHaveBeenCalled();
  });

  it("keeps an untouched plan on the branch it was opened for", async () => {
    const f = await fixture();
    const start = f.screen.getByRole("button", { name: "Start rebase" });
    await expect.element(start).toBeEnabled();

    f.checkOut("release");

    await expect
      .element(f.screen.getByRole("alert"))
      .toMatchTextContent("HEAD changed");
    await expect.element(f.screen.getByText("Rebase topic")).toBeVisible();
    await expect.element(start).toBeDisabled();
  });

  it("goes to the message that has no subject", async () => {
    const f = await fixture();
    await f.screen.getByRole("option", { name: /wip/ }).click();
    await userEvent.keyboard("r");
    const subject = f.screen.getByLabelText("Message subject");
    await subject.fill("");
    await expect
      .element(f.screen.getByRole("option", { name: /wip/ }))
      .toBeVisible();
    await f.screen.getByRole("option", { name: /Add engine/ }).click();
    await expect.element(subject).not.toBeInTheDocument();

    await f.screen.getByRole("button", { name: /^Enter a subject/ }).click();

    await expect.element(subject).toHaveFocus();
    await subject.fill("Work");
    await expect
      .element(f.screen.getByRole("button", { name: "Start rebase" }))
      .toBeEnabled();
  });

  it("selects every commit with Ctrl+A", async () => {
    const f = await fixture();
    await f.screen.getByRole("option", { name: /wip/ }).click();

    await userEvent.keyboard("{Control>}a{/Control}");

    const options = f.screen.getByRole("option");
    await expect
      .element(options.first())
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(options.last())
      .toHaveAttribute("aria-selected", "true");
  });

  it("keeps the submitted plan and messages read-only until Git responds", async () => {
    const f = await fixture();
    const finished = Promise.withResolvers<void>();
    f.started.mockReturnValue(finished.promise);
    const row = f.screen.getByRole("option", { name: /Add engine/ });
    await row.click();
    await userEvent.keyboard("r");
    const subject = f.screen.getByLabelText("Message subject");
    const body = f.screen.getByLabelText("Message body");
    await subject.fill("Submitted");
    await body.fill("Details");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    try {
      await expect.element(f.screen.getByText("Rebasing…")).toBeVisible();
      await expect.element(subject).toHaveAttribute("readonly");
      await expect.element(body).toHaveAttribute("readonly");
      await expect
        .element(f.screen.getByRole("button", { name: "Cancel" }))
        .not.toBeInTheDocument();
      const submitted = f.screen.getByRole("option", { name: /Submitted/ });
      await submitted.click();
      await userEvent.keyboard("d{Escape}{Control>}{Enter}{/Control}");
      await expect.element(submitted).toMatchTextContent(/^reword/);
      await expect.element(subject).toHaveValue("Submitted");
      await expect.element(body).toHaveValue("Details");
      expect(f.started).toHaveBeenCalledOnce();
      expect(f.closed).not.toHaveBeenCalled();
    } finally {
      finished.resolve();
    }
    await expect.poll(() => f.closed).toHaveBeenCalledOnce();
  });

  it("reveals the active commit before keyboard shortcuts act on it", async () => {
    const f = await fixture(repositoryOperation(), 32);
    const plan = f.screen.getByRole("listbox", { name: "Plan" });
    const first = plan.getByRole("option").first();
    const last = plan.getByRole("option", { name: /Add engine/ });
    await first.click();
    expect(plan.element().scrollHeight).toBeGreaterThan(
      plan.element().clientHeight,
    );
    await userEvent.keyboard("{End}");
    await expect.element(last).toHaveAttribute("aria-selected", "true");
    await expect.element(last).toBeInViewport({ ratio: 1 });
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect
      .element(f.screen.getByRole("menuitem", { name: /Move down/ }))
      .toBeDisabled();
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{ArrowUp}");
    const previous = plan.getByRole("option", { name: /wip/ });
    await expect.element(previous).toHaveAttribute("aria-selected", "true");
    await expect.element(previous).toBeInViewport({ ratio: 1 });
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}d");
    await expect.element(previous).toMatchTextContent(/^drop/);
    await expect.element(previous).toBeInViewport({ ratio: 1 });
    await expect
      .element(plan)
      .toHaveAttribute("aria-activedescendant", previous.element().id);
    await userEvent.keyboard("{Home}");
    await expect.element(first).toHaveAttribute("aria-selected", "true");
    await expect.element(first).toBeInViewport({ ratio: 1 });
  });

  it("reads the rest of a long subject with the arrow keys", async () => {
    const f = await fixture(repositoryOperation(), 1);
    const long = f.screen.getByRole("option", { name: /Extra commit 1/ });
    await long.click();
    const subject = long.element().querySelector("[data-subject]");
    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => subject?.scrollLeft).toBeGreaterThan(0);
    await userEvent.keyboard("{ArrowDown}");
    expect(subject?.scrollLeft).toBe(0);
  });

  it("shows a range scrolled out of view before a key changes it and counts its commits", async () => {
    const f = await fixture(repositoryOperation(), 32);
    const plan = f.screen.getByRole("listbox", { name: "Plan" });
    const third = plan.getByRole("option").nth(2);
    await plan.getByRole("option").first().click();
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect
      .element(f.screen.getByRole("menuitem", { name: /^Drop/ }))
      .toBeVisible();
    await expect
      .element(f.screen.getByRole("menuitem", { name: /^Squash into/ }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(plan).toHaveFocus();
    plan.element().scrollTop = plan.element().scrollHeight;
    await expect
      .poll(() => plan.getByRole("option", { name: /Add engine/ }).elements())
      .toHaveLength(1);

    await userEvent.keyboard("d");
    await expect.element(third).toBeInViewport();
    await expect.element(third).toMatchTextContent(/^pick/);

    await userEvent.keyboard("d");
    await expect.element(third).toMatchTextContent(/^drop/);
  });

  it("offers no squash for a commit with nothing older to fold into", async () => {
    const f = await fixture();
    await f.screen
      .getByRole("listbox", { name: "Plan" })
      .getByRole("option", { name: /Add engine/ })
      .click({ button: "right" });
    await expect
      .element(f.screen.getByRole("menuitem", { name: /Squash/ }))
      .toHaveAttribute("aria-disabled", "true");
    await expect
      .element(f.screen.getByRole("menuitem", { name: /Reword/ }))
      .not.toHaveAttribute("aria-disabled", "true");
  });

  it("shows a failed start as a toast and keeps the plan open", async () => {
    const f = await fixture();
    f.started.mockImplementation(() => {
      throw rejected({
        _tag: "OperationFailed",
        reason: "GitRejected",
        detail: "Git refused the rebase.",
      });
    });
    await f.screen.getByRole("button", { name: "Start rebase" }).click();
    await expect
      .element(page.getByText("Git refused the rebase."))
      .toBeVisible();
    await expect
      .element(f.screen.getByRole("region", { name: "Rebase plan" }))
      .toBeVisible();
    expect(f.closed).not.toHaveBeenCalled();
  });

  it("shows where a running plan stopped under the operation controls", async () => {
    const f = await fixture(
      repositoryOperation({
        kind: "rebase",
        phase: "edit",
        revision: "a".repeat(64),
        branch: "topic",
        actions: [{ action: "continue", enabled: true, reason: null }],
        steps: [
          { commit: engine, action: "pick", subject: "Add engine", done: true },
          { commit: wip, action: "edit", subject: "wip", done: true },
          { commit: tests, action: "pick", subject: "Add tests", done: false },
        ],
      }),
    );
    await expect
      .element(f.screen.getByRole("button", { name: "Continue" }))
      .toBeVisible();
    await expect
      .element(f.screen.getByRole("listitem").nth(1))
      .toHaveAttribute("aria-current", "step");
    await expect
      .element(f.screen.getByRole("listitem").nth(1))
      .toMatchTextContent(/edit.*wip/);
  });
  it("keeps a running rebase open while another worktree is shown", async () => {
    const f = await fixture(
      repositoryOperation({
        kind: "rebase",
        phase: "edit",
        revision: "a".repeat(64),
        branch: "topic",
        actions: [{ action: "continue", enabled: true, reason: null }],
        steps: [
          { commit: engine, action: "edit", subject: "Add engine", done: true },
        ],
      }),
    );
    const step = f.screen.getByRole("listitem");
    await expect.element(step).toMatchTextContent(/edit.*Add engine/);

    await f.showWorktree(topicPath);
    await expect.poll(() => f.operationReads).toContain(topicPath);

    await expect.element(step).toMatchTextContent(/edit.*Add engine/);
    expect(f.closed).not.toHaveBeenCalled();
  });
  it("keeps another operation's controls in reach while the plan waits", async () => {
    const f = await fixture(
      repositoryOperation({
        kind: "merge",
        phase: "conflicts",
        revision: "b".repeat(64),
        branch: "topic",
        unresolvedPaths: ["engine.ts"],
        actions: [
          { action: "continue", enabled: false, reason: "Resolve 1 file." },
          { action: "abort", enabled: true, reason: null },
        ],
      }),
    );
    await expect
      .element(f.screen.getByRole("button", { name: "Continue" }))
      .toBeVisible();
    await expect.element(f.screen.getByText("Merge in progress")).toBeVisible();
  });
});

function ActiveOperation() {
  useOperation(useRepositoryScope());
  return null;
}

async function fixture(
  operation = repositoryOperation(),
  extraCommits = 0,
  key = crypto.randomUUID(),
  ask?: RepositoryHistory["ask"],
) {
  const head = historyOid(5 + extraCommits);
  const started = vi.fn<(command: StartOperation) => void | Promise<void>>();
  const closed = vi.fn();
  const { queryClient, publish } = testChanges();
  let branch = "topic";
  const operationReads: string[] = [];
  const history = fakeRepositoryHistory({
    commits: [
      ...Array.from({ length: extraCommits }, (_, offset) => {
        const index = extraCommits - offset;
        return historyCommit(
          historyOid(5 + index),
          [historyOid(4 + index)],
          5 + index,
          `Extra commit ${index} with a subject that is wider than the plan`,
        );
      }),
      historyCommit(fixup, [tests], 5, "fixup! Add tests"),
      historyCommit(tests, [wip], 4, "Add tests"),
      historyCommit(wip, [engine], 3, "wip"),
      historyCommit(engine, [main], 2, "Add engine"),
      historyCommit(main, [], 1, "Base"),
    ],
  });
  const messages: Record<string, string> = {
    [engine]: "Add engine\n\nEngine body\n",
    [wip]: "wip\n",
  };
  const requests = fakeRequests(
    respond(RepositoryOperationsApi.read, async ({ worktreePath }) => {
      operationReads.push(worktreePath);
      return worktreePath === mainPath ? operation : repositoryOperation();
    }),
    respond(RepositoryRefsApi.read, async () =>
      repositoryRefs({
        branches: [
          { name: branch, target: head, worktreePath: mainPath },
          { name: "main", target: main },
        ],
        worktrees: [
          {
            head: { branch, commit: head },
            main: true,
            path: mainPath,
          },
        ],
      }),
    ),
    respond(RepositoryChangesApi.read, async () => repositoryChanges()),
    respond(CommitInspectionApi.messages, async ({ oids }) =>
      commitMessages(oids, messages),
    ),
    respond(RepositoryOperationsApi.start, async (command) => {
      await started(command);
      return {
        outcome: "Rebased" as const,
        operation: repositoryOperation(),
      };
    }),
  );
  const target: RebasePlanTarget = {
    id: crypto.randomUUID(),
    head: { branch: "topic", commit: head },
    ref: "main",
    commit: main,
    from: false,
  };
  const store = createWorkspacePanelStore(key);
  if (!store.getSnapshot().tabs.length)
    store.dispatch({ type: "open", kind: "rebase", input: target });
  const scope = workspacePanelScope();
  function Panel() {
    const state = useStore(store);
    return (
      <PanelFeatureContext.Provider
        value={{
          scope,
          environment: undefined,
          active: true,
          current: true,
          input: state.inputs?.rebase,
          expanded: false,
          expand: () => {},
          showFile: () => undefined,
          dispatch: store.dispatch,
        }}
      >
        <div style={{ height: 520, width: 440 }}>
          <RebasePanel
            history={ask === undefined ? history : { ...history, ask }}
            onClose={closed}
          />
        </div>
      </PanelFeatureContext.Provider>
    );
  }
  const tree = (worktreePath: string) => (
    <RepositoryScopeProvider scope={repositoryScope({ worktreePath })}>
      <Panel />
      <ActiveOperation />
    </RepositoryScopeProvider>
  );
  const screen = await render(tree(mainPath), {
    queryClient,
    environment: { requests },
  });
  return {
    screen,
    started,
    closed,
    operationReads,
    checkOut: (next: string) => {
      branch = next;
      publish([scope.repositoryId], "Refs");
    },
    showWorktree: (worktreePath: string) => screen.rerender(tree(worktreePath)),
  };
}

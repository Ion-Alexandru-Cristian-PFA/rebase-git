import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type {
  RepositoryOperation,
  UndoMove,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  RepositoryReflogApi,
  type ResetFailure,
  type ResetToCommit,
} from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { CommitGraphFixture } from "#tests-support/commit-graph-fixture.tsx";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  conflictedRebase,
  mainPath,
  repositoryId,
  repositoryOperation,
  repositoryRefs,
  repositoryScope,
  resetDiscards,
  topicPath,
} from "#tests-support/fixtures.ts";
import {
  historyCommit as commit,
  type FakeRepositoryHistory,
  fakeRepositoryHistory,
  historyOid,
} from "#tests-support/history.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import {
  ResetConfirmation,
  useResetActions,
} from "#web/features/reset/reset-actions.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const main = historyOid(3);
const parent = historyOid(1);
const base = historyOid(2);
const commits = [
  commit(main, [parent], 0, "Main"),
  commit(parent, [base], 1, "Parent"),
  commit(base, [], 2, "Base"),
];
const history = fakeRepositoryHistory({ commits });
const refsOn = (branch: string) =>
  repositoryRefs({
    branches: [{ name: branch, target: main, worktreePath: mainPath }],
    worktrees: [
      { head: { branch, commit: main }, main: true, path: mainPath },
      { head: { branch: "topic", commit: main }, main: false, path: topicPath },
    ],
  });

describe("reset actions", () => {
  it("resets the current branch to a graph commit with the keyboard", async () => {
    const reset = resetFixture();
    const screen = await renderReset(reset);
    await screen
      .getByRole("grid")
      .getByRole("row", { name: /^Parent,/ })
      .click();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect
      .element(screen.getByRole("menuitem", { name: "Reset" }))
      .toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}");
    await expect
      .element(screen.getByRole("menuitem", { name: "Soft" }))
      .toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(screen.getByRole("menuitem", { name: "Mixed" }))
      .toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => reset.calls)
      .toEqual([
        expect.objectContaining({
          target: parent,
          mode: "mixed",
          expectedHead: main,
          branch: "main",
        }),
      ]);
    await screen.getByRole("button", { name: "Restore main" }).click();
    await expect
      .poll(() => reset.undone)
      .toEqual([
        expect.objectContaining({
          branch: "main",
          from: main,
          to: parent,
          mode: "mixed",
        }),
      ]);
  });

  it("undoes the latest commit and gives its message back to the draft", async () => {
    const reset = resetFixture();
    const screen = await renderReset(reset);
    await screen
      .getByRole("grid")
      .getByRole("row", { name: /^Main,/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Undo commit" }).click();
    await expect
      .poll(() => reset.calls)
      .toEqual([
        expect.objectContaining({
          target: parent,
          mode: "soft",
          expectedHead: main,
          branch: "main",
        }),
      ]);
    await expect
      .poll(() => Object.values(localStorage).join())
      .toContain("Main subject");
    await screen.getByRole("button", { name: "Restore commit" }).click();
    await expect
      .poll(() => Object.values(localStorage).join())
      .not.toContain("Main subject");
  });

  it("lists the files a hard reset discards and sends the confirmed fingerprint", async () => {
    const reset = resetFixture();
    reset.failures.push(resetDiscards("src/config.ts", "src/retry.ts"));
    const screen = await renderReset(reset);
    await openReset(screen, /^Base,/);
    await screen.getByRole("menuitem", { name: "Hard" }).click();
    const confirmation = screen.getByRole("alertdialog", {
      name: `Hard reset main to ${base.slice(0, 8)}?`,
    });
    await expect
      .element(confirmation)
      .toHaveAccessibleDescription("Edits in 2 files");
    await expect
      .element(confirmation.getByRole("listitem").nth(1))
      .toHaveTextContent("src/retry.ts");

    await screen.getByRole("button", { name: "Discard and reset" }).click();
    await expect.element(confirmation).not.toBeInTheDocument();
    expect(reset.calls.at(-1)).toMatchObject({
      target: base,
      mode: "hard",
      discard: "f".repeat(64),
    });
    await expect
      .element(screen.getByRole("button", { name: "Restore main" }))
      .toBeVisible();
  });

  it("keeps a pending discard with the worktree it was asked for", async () => {
    const reset = resetFixture();
    reset.failures.push(resetDiscards("src/config.ts"));
    const answer = reset.holdAnswer();
    const screen = await renderReset(reset);
    const confirmation = screen.getByRole("alertdialog");
    await openReset(screen, /^Base,/);
    await screen.getByRole("menuitem", { name: "Hard" }).click();
    await expect.poll(() => reset.calls).toHaveLength(1);

    await screen.rerender(resetTree(topicPath));
    answer();
    await screen.rerender(resetTree(mainPath));
    await expect.element(confirmation).toBeVisible();
    await screen.rerender(resetTree(topicPath));
    await expect.element(confirmation).not.toBeInTheDocument();
    await screen.rerender(resetTree(mainPath));
    await screen.getByRole("button", { name: "Discard and reset" }).click();

    await expect.poll(() => reset.calls).toHaveLength(2);
    expect(reset.calls[1]).toMatchObject({
      worktreePath: mainPath,
      mode: "hard",
    });
  });

  it("hides a pending discard while another branch is checked out at the same commit", async () => {
    const reset = resetFixture();
    reset.failures.push(resetDiscards("src/config.ts"));
    const screen = await renderReset(reset);
    const confirmation = screen.getByRole("alertdialog", {
      name: `Hard reset main to ${base.slice(0, 8)}?`,
    });
    await openReset(screen, /^Base,/);
    await screen.getByRole("menuitem", { name: "Hard" }).click();
    await expect.element(confirmation).toBeVisible();

    reset.checkOut("release");
    await expect.element(confirmation).not.toBeInTheDocument();
    reset.checkOut("main");
    await expect.element(confirmation).toBeVisible();
    expect(reset.calls).toHaveLength(1);
  });

  it("resets at a rebase edit stop so the stopped commit can be split", async () => {
    const reset = resetFixture(
      conflictedRebase({ phase: "edit", unresolvedPaths: [] }),
    );
    const screen = await renderReset(reset);
    await openReset(screen, /^Parent,/);
    await screen.getByRole("menuitem", { name: "Mixed" }).click();
    await expect
      .poll(() => reset.calls.at(-1))
      .toMatchObject({ target: parent, mode: "mixed", expectedHead: main });
  });

  it("explains why the branch cannot move and reports a moved head", async () => {
    const rebasing = await renderReset(resetFixture(conflictedRebase()));
    await rebasing
      .getByRole("grid")
      .getByRole("row", { name: /^Base,/ })
      .click({ button: "right" });
    const blocked = rebasing.getByRole("menuitem", {
      name: /^Reset/,
    });
    await expect.element(blocked).toMatchTextContent("Rebase in progress");
    await expect.element(blocked).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await rebasing.unmount();

    const moved = resetFixture();
    moved.failures.push({ _tag: "HeadMoved", head: parent });
    const screen = await renderReset(moved);
    await openReset(screen, /^Base,/);
    await screen.getByRole("menuitem", { name: "Soft" }).click();
    await expect.element(screen.getByText("main moved.")).toBeVisible();
  });
});

function resetFixture(operation: RepositoryOperation = repositoryOperation()) {
  const calls: ResetToCommit[] = [];
  const failures: ResetFailure[] = [];
  const undone: UndoMove[] = [];
  const { queryClient, publish } = testChanges();
  let branch = "main";
  let answered = Promise.resolve();
  const requests = fakeRequests(
    respond(RepositoryOperationsApi.read, async () => operation),
    respond(RepositoryRefsApi.read, () => refsOn(branch)),
    respond(RepositoryReflogApi.reset, async (command) => {
      calls.push(command);
      await answered;
      const failure = failures.shift();
      if (failure !== undefined) throw rejected(failure);
      return { head: command.target };
    }),
    respond(CommitInspectionApi.messages, async ({ oids }) =>
      oids.map((oid) => ({ oid, message: "Main subject" })),
    ),
    respond(RepositoryOperationsApi.undo, async (input) => {
      undone.push(input);
    }),
  );
  return {
    requests,
    queryClient,
    calls,
    failures,
    undone,
    checkOut: (next: string) => {
      branch = next;
      publish([repositoryId], "Refs");
    },
    holdAnswer: () => {
      const held = Promise.withResolvers<void>();
      answered = held.promise;
      return held.resolve;
    },
  };
}

async function openReset(
  screen: Awaited<ReturnType<typeof renderReset>>,
  row: RegExp,
) {
  await screen
    .getByRole("grid")
    .getByRole("row", { name: row })
    .click({ button: "right" });
  await screen.getByRole("menuitem", { name: "Reset" }).click();
}

function renderReset(reset: ReturnType<typeof resetFixture>) {
  return render(resetTree(mainPath), {
    environment: { requests: reset.requests },
    queryClient: reset.queryClient,
  });
}

function resetTree(worktreePath: string) {
  return (
    <RepositoryScopeProvider scope={repositoryScope({ worktreePath })}>
      <div style={{ height: 420, width: 900 }}>
        <ResetGraph history={history} />
      </div>
    </RepositoryScopeProvider>
  );
}

function ResetGraph({ history }: { readonly history: FakeRepositoryHistory }) {
  const reset = useResetActions(history);
  return (
    <>
      <CommitGraphFixture
        reader={history}
        reset={reset}
        repositoryName="rebase-test"
        roots={[{ name: "main", oid: main, type: "branch" }]}
      />
      <ResetConfirmation reset={reset} />
    </>
  );
}

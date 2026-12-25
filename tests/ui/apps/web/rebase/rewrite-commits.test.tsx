import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type MovedHead,
  type RepositoryOperation,
  RepositoryOperationsApi,
  type StartOperation,
  type UndoMove,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type RepositoryHead,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { CommitGraphFixture } from "#tests-support/commit-graph-fixture.tsx";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import {
  commitMessages,
  conflictedRebase,
  mainPath,
  operationStarted,
  repositoryChanges,
  repositoryId,
  repositoryOperation,
  repositoryRefs,
  repositoryScope,
  topicPath,
  upstream,
} from "#tests-support/fixtures.ts";
import {
  historyCommit as commit,
  type FakeRepositoryHistory,
  fakeRepositoryHistory,
  historyOid,
} from "#tests-support/history.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import {
  RewordCommit,
  useRewriteCommits,
} from "#web/features/rebase/rewrite-commits.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const typo = historyOid(4);
const retry = historyOid(3);
const debug = historyOid(2);
const base = historyOid(1);
const commits = [
  commit(typo, [retry], 4, "Fix typo"),
  commit(retry, [debug], 3, "Add retry"),
  commit(debug, [base], 2, "Debug logging"),
  commit(base, [], 1, "Base"),
];
const messages: Readonly<Record<string, string>> = {
  [retry]: "Add retry\n\nRetries twice.\n",
  [debug]: "Debug logging\n",
  [typo]: "Fix typo\n",
};

describe("drop and squash commits from the graph", () => {
  it("drops commits that are not next to each other", async () => {
    const f = await renderDrop();
    await f.row("Fix typo").click();
    await userEvent.keyboard("{Control>}");
    await f.row("Debug logging").click();
    await userEvent.keyboard("{/Control}");
    await f.row("Fix typo").click({ button: "right" });

    await f.screen.getByRole("menuitem", { name: "Drop" }).click();
    await expect
      .element(f.screen.getByText("Dropped 2 commits from topic"))
      .toBeVisible();
    await expect.poll(() => f.started).toHaveLength(1);
    expect(f.started[0]).toMatchObject({
      expectedHead: typo,
      operation: {
        _tag: "Rebase",
        onto: { ref: null, commit: base },
        stash: false,
      },
    });
  });

  it("keeps an open reword with the worktree and branch it was asked for", async () => {
    const f = await renderDrop();
    await f.row("Fix typo").click({ button: "right" });
    await f.screen.getByRole("menuitem", { name: "Rewrite" }).click();
    await f.screen.getByRole("menuitem", { name: "Reword…" }).click();
    const dialog = f.screen.getByRole("dialog", {
      name: /^Reword [0-9a-f]{8}$/,
    });
    await expect.element(dialog).toBeVisible();

    await f.switchWorktree(topicPath);
    await expect.element(dialog).not.toBeInTheDocument();
    await f.switchWorktree(mainPath);
    await expect.element(dialog).toBeVisible();
    f.checkOut("release");
    await expect.element(dialog).not.toBeInTheDocument();
    f.checkOut("topic");
    await expect.element(dialog).toBeVisible();
  });

  it("counts the changed files of the worktree it switched to", async () => {
    const unread = Promise.withResolvers<never>();
    const f = await renderDrop({
      readChanges: ({ worktreePath }) =>
        worktreePath === mainPath ? repositoryChanges() : unread.promise,
    });
    const rewrite = f.screen.getByRole("menuitem", { name: "Rewrite" });
    await f.row("Fix typo").click({ button: "right" });
    await expect.element(rewrite).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    await f.switchWorktree(topicPath);
    await f.row("Fix typo").click({ button: "right" });
    await expect.element(rewrite).toHaveAttribute("aria-disabled", "true");
  });

  it("leaves out rewrites a commit can't have", async () => {
    const f = await renderDrop();
    await f.row("Base").click({ button: "right" });

    await expect
      .element(f.screen.getByRole("menuitem", { name: "Copy" }))
      .toBeVisible();
    await expect
      .element(f.screen.getByRole("menuitem", { name: "Rewrite" }))
      .not.toBeInTheDocument();
  });

  it("rewords a commit and undoes it", async () => {
    const moved = { branch: "topic", from: typo, to: historyOid(9) };
    const f = await renderDrop({ moved });
    await f.row("Fix typo").click({ button: "right" });
    await f.screen.getByRole("menuitem", { name: "Rewrite" }).click();
    await f.screen.getByRole("menuitem", { name: "Reword…" }).click();

    const dialog = f.screen.getByRole("dialog", {
      name: /^Reword [0-9a-f]{8}$/,
    });
    const reword = dialog.getByRole("button", { name: "Reword" });
    const subject = dialog.getByRole("textbox").first();
    await expect.element(subject).toHaveValue("Fix typo");
    await expect.element(reword).toBeDisabled();
    await subject.fill("Fix the typo");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect.element(dialog).not.toBeInTheDocument();
    expect(f.started).toEqual([
      expect.objectContaining({
        operation: expect.objectContaining({
          onto: { ref: null, commit: retry },
          plan: [{ commit: typo, action: "reword", message: "Fix the typo" }],
        }),
      }),
    ]);
    await expect
      .element(f.screen.getByText("Reworded “Fix the typo” on topic"))
      .toBeVisible();
    await f.screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(f.screen.getByText("Restored topic")).toBeVisible();
    expect(f.undone).toEqual([
      expect.objectContaining({ ...moved, mode: "hard" }),
    ]);
  });

  it("goes from the subject to the body with Enter and keeps the draft when dismissed", async () => {
    const f = await renderDrop();
    await f.row("Fix typo").click({ button: "right" });
    await f.screen.getByRole("menuitem", { name: "Rewrite" }).click();
    await f.screen.getByRole("menuitem", { name: "Reword…" }).click();
    const subject = f.screen.getByLabelText("Message subject");
    await expect.element(subject).toHaveValue("Fix typo");
    await subject.fill("Fix the typo");

    await userEvent.keyboard("{Enter}");
    const body = f.screen.getByLabelText("Message body");
    await expect.element(body).toHaveFocus();
    await userEvent.keyboard("Why");

    await expect.element(body).toHaveValue("Why");
    expect(f.started).toEqual([]);

    await userEvent.keyboard("{Escape}");
    await expect.element(subject).not.toBeInTheDocument();
    await f.row("Fix typo").click({ button: "right" });
    await f.screen.getByRole("menuitem", { name: "Rewrite" }).click();
    await f.screen.getByRole("menuitem", { name: "Reword…" }).click();
    await expect.element(subject).toHaveValue("Fix the typo");
    await expect.element(body).toHaveValue("Why");
  });

  it("keeps the draft of one commit when another is reworded", async () => {
    const f = await renderDrop({ unpushed: 3 });
    const subject = f.screen.getByLabelText("Message subject");
    const reword = async (name: string) => {
      await f.row(name).click({ button: "right" });
      await f.screen.getByRole("menuitem", { name: "Rewrite" }).click();
      await f.screen.getByRole("menuitem", { name: "Reword…" }).click();
    };
    await reword("Add retry");
    await expect
      .element(f.screen.getByRole("dialog"))
      .toMatchTextContent(`Reword ${retry.slice(0, 8)}`);
    await subject.fill("Add a retry");
    await userEvent.keyboard("{Escape}");
    await reword("Fix typo");
    await subject.fill("Fix the typo");
    await f.screen.getByRole("button", { name: "Reword" }).click();
    await expect.poll(() => f.started).toHaveLength(1);
    await expect.element(subject).not.toBeInTheDocument();

    await reword("Add retry");
    await expect.element(subject).toHaveValue("Add a retry");
  });

  it("squashes a commit into its parent without asking, keeping both messages", async () => {
    const f = await renderDrop({ unpushed: 3 });
    await f.row("Add retry").click({ button: "right" });

    await f.screen.getByRole("menuitem", { name: "Rewrite" }).click();
    await f.screen
      .getByRole("menuitem", { name: "Squash into parent" })
      .click();

    await expect.poll(() => f.started).toHaveLength(1);
    expect(f.started[0]).toMatchObject({
      expectedHead: typo,
      operation: {
        _tag: "Rebase",
        onto: { ref: null, commit: base },
        plan: [
          {
            commit: debug,
            action: "pick",
            message: "Debug logging\n\nAdd retry\n\nRetries twice.",
          },
          { commit: retry, action: "squash", message: null },
          { commit: typo, action: "pick", message: null },
        ],
      },
    });
  });

  it("squashes selected commits into the oldest of them", async () => {
    const f = await renderDrop();
    await f.row("Fix typo").click();
    await userEvent.keyboard("{Shift>}");
    await f.row("Add retry").click();
    await userEvent.keyboard("{/Shift}");
    await f.row("Fix typo").click({ button: "right" });

    await f.screen.getByRole("menuitem", { name: "Rewrite" }).click();
    await f.screen.getByRole("menuitem", { name: "Squash" }).click();
    await expect
      .element(f.screen.getByText("Squashed into “Add retry” on topic"))
      .toBeVisible();

    await expect.poll(() => f.started).toHaveLength(1);
    expect(f.started[0]).toMatchObject({
      operation: {
        _tag: "Rebase",
        onto: { ref: null, commit: debug },
        plan: [
          {
            commit: retry,
            action: "pick",
            message: "Add retry\n\nRetries twice.\n\nFix typo",
          },
          { commit: typo, action: "squash", message: null },
        ],
      },
    });
  });

  it.each([
    { reason: "Read only", writable: false },
    { reason: "Detached HEAD", head: { commit: typo } },
    { reason: "Rebase in progress", operation: conflictedRebase() },
  ])("says why it can't drop: $reason", async ({ reason, ...state }) => {
    const f = await renderDrop(state);
    await f.row("Add retry").click({ button: "right" });
    const drop = f.screen.getByRole("menuitem", { name: /^Rewrite/ });
    await expect.element(drop).toHaveAttribute("aria-disabled", "true");
    await expect.element(drop).toMatchTextContent(reason);
  });
});

async function renderDrop({
  writable = true,
  head: initialHead = { branch: "topic", commit: typo },
  operation = repositoryOperation(),
  readChanges = () => repositoryChanges(),
  unpushed = 2,
  moved,
}: {
  readonly writable?: boolean;
  readonly head?: RepositoryHead;
  readonly operation?: RepositoryOperation;
  readonly readChanges?: Parameters<
    typeof respond<typeof RepositoryChangesApi.read>
  >[1];
  readonly unpushed?: number;
  readonly moved?: MovedHead;
} = {}) {
  const started: StartOperation[] = [];
  const undone: UndoMove[] = [];
  const { queryClient, publish } = testChanges();
  let head = initialHead;
  const history = fakeRepositoryHistory({ commits });
  const tree = (worktreePath: string) => (
    <RepositoryScopeProvider
      scope={repositoryScope({ writable, worktreePath })}
    >
      <div style={{ height: 420, width: 900 }}>
        <DropGraph history={history} />
      </div>
    </RepositoryScopeProvider>
  );
  const screen = await render(tree(mainPath), {
    queryClient,
    environment: {
      requests: fakeRequests(
        respond(RepositoryOperationsApi.read, async () => operation),
        respond(RepositoryRefsApi.read, async () =>
          repositoryRefs({
            branches: [
              {
                name: "topic",
                target: typo,
                upstream: upstream("origin/topic", { ahead: unpushed }),
                worktreePath: mainPath,
              },
            ],
            worktrees: [
              { head, main: true, path: mainPath },
              {
                head: { branch: "other", commit: typo },
                main: false,
                path: topicPath,
              },
            ],
          }),
        ),
        respond(RepositoryChangesApi.read, readChanges),
        respond(CommitInspectionApi.messages, async ({ oids }) =>
          commitMessages(oids, messages),
        ),
        respond(RepositoryOperationsApi.start, async (input) => {
          started.push(input);
          return { ...operationStarted("Rebased"), ...(moved && { moved }) };
        }),
        respond(RepositoryOperationsApi.undo, async (input) => {
          undone.push(input);
        }),
      ),
    },
  });
  return {
    screen,
    started,
    undone,
    checkOut: (branch: string) => {
      head = { branch, commit: typo };
      publish([repositoryId], "Refs");
    },
    switchWorktree: (worktreePath: string) =>
      screen.rerender(tree(worktreePath)),
    row: (subject: string) =>
      screen.getByRole("row", {
        name: new RegExp(`^${subject},`),
        includeHidden: true,
      }),
  };
}

function DropGraph({ history }: { readonly history: FakeRepositoryHistory }) {
  const rewrite = useRewriteCommits(history);
  return (
    <>
      <CommitGraphFixture
        reader={history}
        rewrite={rewrite}
        repositoryName="rebase-test"
        roots={[{ name: "topic", oid: typo, type: "branch" }]}
      />
      <RewordCommit rewrite={rewrite} />
    </>
  );
}

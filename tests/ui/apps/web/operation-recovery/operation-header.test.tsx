import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import type { RepositoryChangeKind } from "#contracts/environment-connection/environment-rpc.contract.ts";
import {
  type CommitChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type ExecuteOperation,
  type OperationExecuted,
  type RepositoryOperation,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changedFile,
  commitId,
  conflictedRebase,
  repositoryChanges,
  repositoryOperation,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
import { OperationChip } from "#web/features/operation-recovery/operation-chip.tsx";
import { OperationRecoveryNotice } from "#web/features/operation-recovery/operation-recovery-toast.tsx";
import { WorkingChanges } from "#web/features/working-changes/working-changes.tsx";
import { PanelFeatureContext } from "#web/features/workspace-panel/api.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const path = "src/app.ts";
const scope = repositoryScope({ repositoryId: crypto.randomUUID() });
const panelScope = workspacePanelScope();
const panelFeature = {
  scope: { ...scope, environmentId: "local" },
  environment: undefined,
  active: true,
  current: true,
  input: undefined,
  expanded: false,
  expand: () => undefined,
  showFile: () => undefined,
  dispatch: () => undefined,
};

function conflicted(): RepositoryOperation {
  return conflictedRebase({
    subject: "Add engine",
    unresolvedPaths: [path],
  });
}

function ready(): RepositoryOperation {
  return conflictedRebase({
    phase: "ready",
    revision: "two",
    unresolvedPaths: [],
    actions: [
      { action: "continue", enabled: true, reason: null },
      { action: "abort", enabled: true, reason: null },
    ],
  });
}

function showPanel(open: boolean) {
  saveWorkspacePanel(panelScope, {
    tabs: ["changes"],
    active: "changes",
    open,
  });
}

async function fixture({ headerVisible = true } = {}) {
  let operation = conflicted();
  const environmentChanges = testChanges();
  let staged: string[] = [];
  const execute = vi.fn(
    (_command: ExecuteOperation): OperationExecuted => operation,
  );
  const open = vi.fn();
  const commit = vi.fn((_command: CommitChanges) => undefined);
  const changes = () =>
    repositoryChanges({
      revision: operation.revision,
      message: "Stopped commit",
      unstaged: operation.unresolvedPaths.map((file) => changedFile(file, "U")),
      staged: staged.map((file) => changedFile(file, "A")),
    });
  const requests = fakeRequests(
    respond(RepositoryOperationsApi.read, () => operation),
    respond(RepositoryOperationsApi.execute, (command) => execute(command)),
    respond(RepositoryChangesApi.read, () => changes()),
    respond(RepositoryChangesApi.commit, (command) => {
      commit(command);
      staged = [];
      return { changes: changes(), diff: null };
    }),
  );
  await render(
    <RepositoryScopeProvider scope={scope}>
      <TestWorkspacePanel scope={panelScope}>
        <OperationRecoveryNotice repositoryName="catalog-api" />
        <div data-testid="top-bar">
          <OperationChip
            scope={scope}
            headerVisible={headerVisible}
            onOpen={open}
          >
            {null}
          </OperationChip>
        </div>
        <div
          className="dark text-foreground"
          style={{ width: 1100, height: 700 }}
        >
          <PanelFeatureContext.Provider value={panelFeature}>
            <WorkingChanges
              target={{
                repositoryId: scope.repositoryId,
                worktreePath: scope.worktreePath,
                draftKey: JSON.stringify([crypto.randomUUID()]),
                active: true,
                current: true,
              }}
              writable
            />
          </PanelFeatureContext.Provider>
        </div>
      </TestWorkspacePanel>
    </RepositoryScopeProvider>,
    {
      environment: { requests },
      queryClient: environmentChanges.queryClient,
      notifications: { currentRepositoryId: scope.repositoryId },
    },
  );
  return {
    execute,
    open,
    commit,
    stage: (files: string[]) => {
      staged = files;
    },
    set: (next: RepositoryOperation) => {
      operation = next;
    },
    change: (kind: RepositoryChangeKind) => {
      environmentChanges.publish([scope.repositoryId], kind);
    },
  };
}

const header = () => page.getByRole("region", { name: "Operation" });

const stale = {
  _tag: "OperationFailed",
  reason: "Stale",
  detail: "Git state changed.",
} as const;

describe("operation header in the Changes tab", () => {
  beforeEach(() => localStorage.clear());

  it("replaces the toast while the Changes panel is visible", async () => {
    showPanel(true);
    const f = await fixture();
    await expect
      .element(
        header().getByRole("heading", {
          name: "Rebasing topic at “Add engine” 1 file with conflicts · 3/8",
        }),
      )
      .toBeVisible();
    await expect
      .element(header().getByRole("button", { name: "Continue" }))
      .toBeDisabled();
    await expect
      .element(page.getByRole("region", { name: "Git operation" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByTestId("top-bar")).toBeEmptyDOMElement();

    f.set(ready());
    f.change("Index");
    await expect
      .element(header().getByRole("button", { name: "Continue" }))
      .toBeEnabled();
    await header().getByRole("button", { name: "Continue" }).click();
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ action: "continue", revision: "two" }),
    );
  });

  it("continues with the keyboard, but not at an edit stop where the keys commit", async () => {
    showPanel(true);
    const f = await fixture();
    const next = header().getByRole("button", { name: "Continue" });
    await expect.element(next).toBeDisabled();
    const stopped = editStop();
    f.set({
      ...stopped,
      actions: stopped.actions.map((action) => ({ ...action, enabled: true })),
    });
    f.change("Index");
    await expect.element(next).toBeEnabled();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(f.execute).not.toHaveBeenCalled();

    f.set(ready());
    f.change("Index");
    await expect
      .element(next)
      .toHaveAttribute("aria-keyshortcuts", expect.stringContaining("Enter"));
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect
      .poll(() => f.execute)
      .toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ action: "continue", revision: "two" }),
      );
  });

  it("commits staged changes at a rebase edit stop but takes no message while Continue uses its own", async () => {
    showPanel(true);
    const f = await fixture();
    f.stage(["src/part.ts"]);
    f.change("Index");
    await expect.element(page.getByText("Uses Git's message")).toBeVisible();
    await expect
      .element(page.getByLabelText("Commit subject"))
      .not.toBeInTheDocument();

    f.set(editStop());
    f.change("Index");
    await page.getByLabelText("Commit subject").fill("First part");
    const commit = page.getByRole("button", { name: "Commit", exact: true });
    await commit.click();
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ amend: false, message: "First part" }),
    );
  });

  it("turns Amend on with the commit's message at an edit stop until it is turned off", async () => {
    showPanel(true);
    const f = await fixture();
    f.stage(["src/part.ts"]);
    f.set({ ...editStop(), editing: commitId });
    f.change("Index");
    const amend = page.getByRole("checkbox", { name: "Amend last commit" });

    await expect.element(amend).toBeChecked();
    await expect
      .element(page.getByLabelText("Commit subject"))
      .toHaveValue("Stopped commit");

    await amend.click();
    await expect.element(amend).not.toBeChecked();
    f.stage(["src/part.ts", "src/other.ts"]);
    f.change("Index");
    await expect
      .element(page.getByRole("button", { name: "Commit", exact: true }))
      .toBeVisible();
    await expect.element(amend).not.toBeChecked();
  });

  it("says that uncommitted edits are set aside", async () => {
    showPanel(true);
    const f = await fixture();
    f.set({ ...conflicted(), autostash: true });
    f.change("Index");

    await expect
      .element(header())
      .toMatchTextContent("Local changes autostashed.");
  });

  it("shows the operation in the top bar only while its header is out of sight, as a way to it", async () => {
    showPanel(true);
    const f = await fixture({ headerVisible: false });
    const chip = page.getByTestId("top-bar").getByRole("button");

    await expect
      .element(chip)
      .toMatchTextContent("Rebase · 1 file with conflicts");
    await chip.click();
    expect(f.open).toHaveBeenCalledOnce();
  });

  it("keeps a way to the conflicts when set-aside edits don't fit after Continue", async () => {
    showPanel(true);
    const f = await fixture();
    f.set(ready());
    f.change("Index");
    f.execute.mockImplementationOnce(() => {
      f.set(idle());
      return { ...idle(), stashKept: true };
    });

    await header().getByRole("button", { name: "Continue" }).click();

    await expect
      .element(page.getByText("Your uncommitted edits conflict"))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Open changes" }))
      .toBeVisible();
  });

  it("says why Continue waits once the conflicts are resolved", async () => {
    showPanel(true);
    const f = await fixture();
    f.set({
      ...ready(),
      actions: [
        {
          action: "continue",
          enabled: false,
          reason: "1 file from the rebase has unstaged changes.",
        },
      ],
    });
    f.change("Index");

    await expect
      .element(header())
      .toMatchTextContent("1 file from the rebase has unstaged changes.");
  });

  it("keeps the toast while the Changes panel is hidden", async () => {
    showPanel(false);
    await fixture();
    await expect
      .element(page.getByRole("region", { name: "Git operation" }))
      .toBeVisible();
  });

  it("skips a cherry-picked commit with nothing to commit in one click and leaves the resolved conflict", async () => {
    showPanel(true);
    const f = await fixture();
    await expect
      .element(page.getByRole("region", { name: "Conflict", exact: true }))
      .toBeVisible();
    f.set(nothingToCommit());
    f.change("Index");

    await expect
      .element(header().getByRole("heading"))
      .toHaveTextContent(
        "Cherry-picking “Add engine” onto releaseNothing to commit · 2/3",
      );
    await expect
      .element(page.getByRole("region", { name: "Conflict", exact: true }))
      .not.toBeInTheDocument();
    await header().getByRole("button", { name: "Skip commit" }).click();

    expect(f.execute).toHaveBeenCalledWith(
      expect.objectContaining({ action: "skip", revision: "empty" }),
    );
  });

  it("asks to continue again when something else was staged since the review", async () => {
    showPanel(true);
    const f = await fixture();
    f.set(ready());
    f.change("Index");
    f.execute.mockImplementationOnce(() => {
      f.set({ ...ready(), revision: "three", staged: "another file" });
      throw rejected(stale);
    });
    const proceed = header().getByRole("button", { name: "Continue" });

    await proceed.click();

    await expect.element(page.getByText("The changes moved on.")).toBeVisible();
    expect(f.execute).toHaveBeenCalledOnce();
    await proceed.click();
    expect(f.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "continue", revision: "three" }),
    );
  });

  it("says that continuing a stage-only cherry-pick commits nothing", async () => {
    showPanel(true);
    const f = await fixture();
    f.set({ ...ready(), kind: "cherry-pick", stagesOnly: true });
    f.change("Index");

    await expect
      .element(page.getByText("Continues without a commit"))
      .toBeVisible();
  });

  it("continues once more with the fresh revision after a stale rejection", async () => {
    showPanel(true);
    const f = await fixture();
    f.set(ready());
    f.change("Index");
    f.execute
      .mockImplementationOnce(() => {
        f.set({ ...ready(), revision: "three" });
        throw rejected(stale);
      })
      .mockImplementationOnce(() => {
        f.set(idle());
        return idle();
      });

    await header().getByRole("button", { name: "Continue" }).click();

    await expect
      .element(page.getByRole("heading", { name: "Rebased topic" }))
      .toBeVisible();
    expect(f.execute.mock.calls.map(([command]) => command.revision)).toEqual([
      "two",
      "three",
    ]);
    await expect
      .element(page.getByRole("region", { name: "Working changes" }))
      .toHaveFocus();
  });
});

describe("paused operation in the new interface", () => {
  beforeEach(() => {
    localStorage.clear();
    saveNewUi(true);
    showPanel(true);
  });
  afterEach(() => saveNewUi(false));

  const subject = () => page.getByRole("textbox", { name: "Commit subject" });

  it("finishes a merge from the commit form, with Git's message until you change it", async () => {
    const f = await fixture();
    f.set(merging({ phase: "conflicts", unresolvedPaths: [path] }));
    f.change("Index");
    const finish = page.getByRole("button", { name: "Commit merge" });
    await expect.element(subject()).toHaveValue("Merge branch 'topic'");
    await expect.element(finish).toBeDisabled();
    await expect.element(page.getByText("Resolve conflicts")).toBeVisible();
    await expect.element(header()).not.toBeInTheDocument();

    const message = "Merge branch 'topic'\n\n    run this\n\n\nand that";
    f.set(merging({ message }));
    f.change("Index");
    await finish.click();
    expect(f.execute.mock.lastCall?.[0]).toMatchObject({ message });

    await subject().fill("");
    await page.getByRole("button", { name: "Commit merge…" }).click();
    await expect.element(subject()).toHaveFocus();
    await subject().fill("Bring in topic");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect
      .poll(() => f.execute)
      .toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: "continue",
          message: expect.stringMatching(/^Bring in topic\n/),
        }),
      );
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it("names the merge once the message no longer does", async () => {
    const f = await fixture();
    f.set(merging({ mergedBranch: "topic", message: "Release fixes" }));
    f.change("Index");
    const note = page.getByText(/^Merging topic into/);
    await expect.element(subject()).toHaveValue("Release fixes");
    await expect.element(note).toBeVisible();

    await subject().fill("Merge branch 'topic'");

    await expect.element(note).not.toBeInTheDocument();
  });

  it("starts the same merge with its own message after an aborted one was edited", async () => {
    const f = await fixture();
    f.set(merging());
    f.change("Index");
    await expect.element(subject()).toHaveValue("Merge branch 'topic'");
    await subject().fill("Never committed");
    f.set(idle());
    f.change("Index");
    await expect.element(subject()).toHaveValue("");

    f.set(merging());
    f.change("Index");

    await expect.element(subject()).toHaveValue("Merge branch 'topic'");
  });

  it("offers to commit or to continue at a rebase edit stop, and to abort after asking", async () => {
    const f = await fixture();
    f.stage(["src/part.ts"]);
    f.set(editStop());
    f.change("Index");
    await subject().fill("First part");
    await expect
      .element(page.getByRole("button", { name: "Continue rebase" }))
      .toBeDisabled();
    await page.getByRole("button", { name: "Commit", exact: true }).click();
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "First part" }),
    );

    const abort = page.getByRole("button", { name: "Abort…", exact: true });
    await abort.click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(abort).toHaveFocus();
    await abort.click();
    await page.getByRole("alertdialog").getByText("Abort").last().click();

    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ action: "abort", revision: "edit" }),
    );
  });

  it("skips a commit with nothing to commit and says why", async () => {
    const f = await fixture();
    f.set(nothingToCommit());
    f.change("Index");

    await expect
      .element(page.getByRole("region", { name: "Commit editor" }))
      .toMatchTextContent(
        "Cherry-picking “Add engine” onto release · commit 2 of 3",
      );
    await page.getByRole("button", { name: "Skip commit" }).click();

    expect(f.execute).toHaveBeenCalledWith(
      expect.objectContaining({ action: "skip", revision: "empty" }),
    );
  });
});

function merging(
  operation: Partial<RepositoryOperation> = {},
): RepositoryOperation {
  const ready = operation.phase !== "conflicts";
  return repositoryOperation({
    kind: "merge",
    phase: "ready",
    revision: ready ? "merged" : "merging",
    branch: "main",
    commit: commitId,
    message: "Merge branch 'topic'",
    actions: [
      { action: "continue", enabled: ready, reason: null },
      { action: "abort", enabled: true, reason: null },
    ],
    ...operation,
  });
}

function editStop(): RepositoryOperation {
  return conflictedRebase({
    phase: "edit",
    revision: "edit",
    unresolvedPaths: [],
    actions: [
      { action: "continue", enabled: false, reason: null },
      { action: "abort", enabled: true, reason: null },
    ],
  });
}

function nothingToCommit(): RepositoryOperation {
  return repositoryOperation({
    kind: "cherry-pick",
    phase: "empty",
    revision: "empty",
    branch: "release",
    subject: "Add engine",
    progress: { current: 2, total: 3 },
    actions: [
      { action: "continue", enabled: false, reason: "Nothing to commit." },
      { action: "skip", enabled: true, reason: null },
      { action: "abort", enabled: true, reason: null },
    ],
  });
}

function idle(): RepositoryOperation {
  return repositoryOperation({ revision: "finished" });
}

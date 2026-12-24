import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import type { RepositoryChangeKind } from "#contracts/environment-connection/environment-rpc.contract.ts";
import {
  type CommitChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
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
    (_command: { readonly revision: string }): OperationExecuted => operation,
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

  it("commits staged changes at a rebase edit stop but takes no message while Continue uses its own", async () => {
    showPanel(true);
    const f = await fixture();
    f.stage(["src/part.ts"]);
    f.change("Index");
    await expect
      .element(page.getByText("Continue uses the message Git prepared."))
      .toBeVisible();
    await expect
      .element(page.getByLabelText("Commit subject"))
      .not.toBeInTheDocument();

    f.set(editStop());
    f.change("Index");
    await page.getByLabelText("Commit subject").fill("First part");
    const commit = page.getByRole("button", { name: "Commit 1 staged file" });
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
      .element(page.getByRole("button", { name: "Commit 2 staged files" }))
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
      .toMatchTextContent(
        "Your uncommitted edits come back when the rebase ends.",
      );
  });

  it("shows the operation in the top bar only while its header is out of sight, as a way to it", async () => {
    showPanel(true);
    const f = await fixture({ headerVisible: false });
    const chip = page.getByTestId("top-bar").getByRole("button");

    await expect
      .element(chip)
      .toMatchTextContent("Rebasing topic· 1 file with conflicts · 3/8");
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

    await expect
      .element(
        page.getByText(
          "The changes moved on. Review them, then continue again.",
        ),
      )
      .toBeVisible();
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
      .element(
        page.getByText(
          "Continue stages the remaining changes without committing.",
        ),
      )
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

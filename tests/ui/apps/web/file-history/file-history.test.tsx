import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  CommitInspectionApi,
  type InspectCommitDiff,
} from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { FileHistoryApi } from "#contracts/file-history/file-history.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  commitId,
  commitInspection,
  fileHistoryEntry,
  fileHistorySlice,
  mainPath,
  repositoryRefs,
  repositoryScope,
  worktree,
} from "#tests-support/fixtures.ts";
import { historyOid } from "#tests-support/history.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import { CommitInspection } from "#web/features/commit-inspection/commit-inspection.tsx";
import { FileHistoryPanel } from "#web/features/file-history/file-history-panel.tsx";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";
import { WorkspacePanel } from "#web/features/workspace-panel/workspace-panel.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const scope = repositoryScope();
const histories: Record<string, ReturnType<typeof fileHistoryEntry>[]> = {
  "src/app.ts": [
    fileHistoryEntry({ oid: historyOid(0), subject: "Tidy the app" }),
    fileHistoryEntry({
      oid: historyOid(1),
      subject: "Move the app",
      status: "R",
      previousPath: "lib/app.ts",
    }),
    fileHistoryEntry({
      oid: historyOid(2),
      subject: "Add the app",
      path: "lib/app.ts",
      status: "A",
    }),
  ],
  "src/notes.md": [
    fileHistoryEntry({ oid: historyOid(0), path: "src/notes.md" }),
  ],
  "src/long.ts": Array.from({ length: 250 }, (_, index) =>
    fileHistoryEntry({
      oid: historyOid(index),
      path: "src/long.ts",
      subject: `Change ${index}`,
    }),
  ),
};

function CommitChoice() {
  const dispatch = usePanelFeature()?.dispatch;
  return (
    <input
      aria-label="Shown commit"
      onChange={({ target }) =>
        dispatch?.({
          type: "input",
          kind: "commit",
          input: historyOid(Number(target.value)),
        })
      }
    />
  );
}

const movedHead = "b".repeat(40);

async function fixture() {
  const diffs = vi.fn((command: InspectCommitDiff) => changeDiff(command.path));
  const skips: string[] = [];
  const selects = vi.fn();
  const details = vi.fn();
  let head = commitId;
  let held = Promise.resolve();
  const { queryClient, publish } = testChanges();
  const requests = fakeRequests(
    respond(CommitInspectionApi.inspect, (command) =>
      commitInspection({
        oid: command.oid,
        files: [
          changedFile("src/app.ts"),
          changedFile("src/notes.md"),
          changedFile("src/long.ts"),
        ],
      }),
    ),
    respond(CommitInspectionApi.inspectDiff, (command) => diffs(command)),
    respond(FileHistoryApi.read, async (command) => {
      const { path, skip, limit, from } = command;
      const moved = command.head === movedHead;
      skips.push(`${moved ? "moved " : ""}${skip}`);
      if (moved) await held;
      const history = [
        ...(moved
          ? [fileHistoryEntry({ oid: movedHead, path, subject: "New change" })]
          : []),
        ...(histories[path] ?? []),
      ];
      return fileHistorySlice(history, skip, limit, from?.oid);
    }),
    respond(RepositoryRefsApi.read, () =>
      repositoryRefs({
        worktrees: [
          {
            ...worktree(mainPath, "main"),
            head: { branch: "main", commit: head },
          },
        ],
      }),
    ),
  );
  const panelScope = workspacePanelScope();
  saveWorkspacePanel(panelScope, {
    tabs: ["commit"],
    active: "commit",
    open: true,
    inputs: { commit: historyOid(0) },
  });
  const screen = await render(
    <div className="dark text-foreground" style={{ width: 1200, height: 650 }}>
      <TestWorkspacePanel scope={panelScope}>
        <WorkspacePanel.Group>
          <WorkspacePanel.Sidebar />
          <WorkspacePanel.Main>{() => null}</WorkspacePanel.Main>
          <WorkspacePanel.Pane
            contents={{
              commit: (
                <>
                  <CommitChoice />
                  <CommitInspection
                    onOpenCommit={() => {}}
                    scope={{
                      repositoryId: scope.repositoryId,
                      worktreePath: scope.worktreePath,
                    }}
                    connected
                    writable
                  />
                </>
              ),
              history: (
                <RepositoryScopeProvider scope={scope}>
                  <FileHistoryPanel
                    onOpenDetails={details}
                    onSelectCommit={selects}
                  />
                </RepositoryScopeProvider>
              ),
            }}
          />
        </WorkspacePanel.Group>
      </TestWorkspacePanel>
    </div>,
    { environment: { requests }, queryClient },
  );
  const openHistory = async (path: string, from = 0) => {
    await screen
      .getByRole("tab", { name: "Commit details", exact: true })
      .click();
    await screen.getByLabelText("Shown commit").fill(String(from));
    await expect
      .element(screen.getByText(historyOid(from).slice(0, 8)).first())
      .toBeVisible();
    await screen
      .getByRole("button", { name: path, exact: true })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "File history" }).click();
  };
  const moveHead = () => {
    let release = () => {};
    held = new Promise((resolve) => {
      release = resolve;
    });
    head = movedHead;
    publish([scope.repositoryId], "Refs");
    return release;
  };
  return { screen, diffs, skips, selects, details, openHistory, moveHead };
}

describe("file history", () => {
  it("opens a tab per file, follows renames into the diff and reuses an open tab", async () => {
    const { screen, diffs, openHistory } = await fixture();

    await openHistory("src/app.ts");
    const tab = screen.getByRole("tab", { name: "History: app.ts" });
    await expect.element(tab).toHaveAttribute("aria-selected", "true");
    await expect.element(tab).toHaveFocus();
    await expect.element(screen.getByText("Commits (3)")).toBeInTheDocument();
    await screen.getByRole("option", { name: /Move the app/ }).click();
    await expect
      .poll(() => diffs.mock.calls.at(-1)?.[0])
      .toMatchObject({
        oid: historyOid(1),
        path: "src/app.ts",
        previousPath: "lib/app.ts",
      });

    await openHistory("src/notes.md");
    await expect
      .element(screen.getByRole("tab", { name: "History: notes.md" }))
      .toHaveAttribute("aria-selected", "true");
    await openHistory("src/app.ts");

    await expect
      .element(screen.getByRole("tab", { name: "History: app.ts" }))
      .toHaveAttribute("aria-selected", "true");
    expect(
      screen
        .getByRole("tab")
        .elements()
        .map((tab) => tab.textContent),
    ).toEqual(["Commit details", "History: app.ts", "History: notes.md"]);
  });
  it("opens from the plus menu for the file in view", async () => {
    const { screen } = await fixture();
    const plus = screen.getByRole("button", { name: "Open tab" });
    await screen
      .getByRole("button", { name: "src/notes.md", exact: true })
      .click();

    await plus.click();
    await screen
      .getByRole("menuitem", { name: "File history notes.md" })
      .click();
    await expect
      .element(screen.getByRole("tab", { name: "History: notes.md" }))
      .toHaveAttribute("aria-selected", "true");

    await plus.click();
    await screen.getByRole("menuitem", { name: "Reflog" }).click();
    await plus.click();
    await expect
      .element(screen.getByRole("menuitem", { name: "Blame Select a file" }))
      .toHaveAttribute("aria-disabled", "true");
  });
  it("shows a clicked commit in the graph and opens its details with a double click or Enter", async () => {
    const { screen, selects, details, openHistory } = await fixture();
    await openHistory("src/app.ts");

    await screen.getByRole("option", { name: /Tidy the app/ }).click();
    expect(selects.mock.calls).toEqual([[historyOid(0)]]);
    expect(details).not.toHaveBeenCalled();
    await screen.getByRole("option", { name: /Move the app/ }).dblClick();
    expect(details.mock.calls).toEqual([[historyOid(1)]]);
    await userEvent.keyboard("{ArrowDown}{Enter}");

    expect(details.mock.calls.at(-1)).toEqual([historyOid(2)]);
  });
  it("keeps the commits left of the diff in the new interface", async () => {
    saveNewUi(true);
    try {
      const { screen, openHistory } = await fixture();
      await openHistory("src/app.ts");
      const left = (element: Element) => element.getBoundingClientRect().left;
      const diff = screen.getByRole("region", { name: "Commit file diff" });
      await expect.element(diff).toBeVisible();

      expect(
        left(screen.getByRole("listbox", { name: "Commits" }).element()),
      ).toBeLessThan(left(diff.element()));
    } finally {
      saveNewUi(false);
    }
  });
  it("starts on the commit it is opened from, however old, until another is picked", async () => {
    const { screen, skips, openHistory } = await fixture();
    const list = screen.getByRole("listbox", { name: "Commits" });
    const selected = list.getByRole("option", { selected: true });

    await openHistory("src/long.ts", 150);
    await expect.element(selected).toMatchTextContent(/^Change 150/);
    await expect.element(selected).toBeInViewport();
    expect(new Set(skips)).toEqual(new Set(["0"]));
    await list.getByRole("option", { name: /Change 152/ }).click();
    await expect.element(selected).toMatchTextContent(/^Change 152/);

    await openHistory("src/long.ts", 120);
    await expect.element(selected).toMatchTextContent(/^Change 120/);
    await expect.element(selected).toBeInViewport();
    await list.getByRole("option", { name: /Change 121/ }).click();
    await openHistory("src/long.ts", 120);

    await expect.element(selected).toMatchTextContent(/^Change 120/);
  });
  it("renders only the visible commits and reads one more page at a time", async () => {
    const { screen, skips, openHistory } = await fixture();

    await openHistory("src/long.ts");
    const list = screen.getByRole("listbox", { name: "Commits" });
    await expect
      .element(screen.getByText("Commits (100+)"))
      .toBeInTheDocument();
    expect(list.getByRole("option").elements().length).toBeLessThan(100);
    await list.getByRole("option", { name: /Change 0/ }).click();
    await userEvent.keyboard("{End}");
    await expect
      .element(screen.getByText("Commits (200+)"))
      .toBeInTheDocument();
    await userEvent.keyboard("{End}");

    await expect.element(screen.getByText("Commits (250)")).toBeInTheDocument();
    await userEvent.keyboard("{End}");
    await expect
      .element(list.getByRole("option", { name: /Change 249/ }))
      .toBeInViewport();
    expect(skips.filter((skip) => skip !== "0")).toEqual(["100", "200"]);
    const viewport = list.element();
    viewport.scrollTop = 0;
    viewport.dispatchEvent(new Event("scroll"));
    await expect
      .element(list.getByRole("option", { name: /Change 0/ }))
      .toBeInViewport();
    expect(
      document.getElementById(
        viewport.getAttribute("aria-activedescendant") ?? "",
      )?.textContent,
    ).toContain("Change 249");
  });
  it("keeps showing the history while a moved HEAD is read and the picked commit after it", async () => {
    const { screen, diffs, skips, openHistory, moveHead } = await fixture();
    await openHistory("src/long.ts");
    const list = screen.getByRole("listbox", { name: "Commits" });
    await list.getByRole("option", { name: /Change 0/ }).click();
    await userEvent.keyboard("{End}");
    await expect
      .element(screen.getByText("Commits (200+)"))
      .toBeInTheDocument();
    await userEvent.keyboard("{End}");
    await userEvent.keyboard("{ArrowUp>49/}");
    const picked = list.getByRole("option", { selected: true });
    const pickedText = picked.element().textContent;
    const pickedOid = picked.element().getAttribute("data-oid");

    const release = moveHead();
    await expect.poll(() => skips).toContain("moved 0");

    await expect.element(list.getByRole("option").first()).toBeVisible();
    await expect
      .element(screen.getByText("Loading history…"))
      .not.toBeInTheDocument();
    expect(diffs.mock.calls.at(-1)?.[0].oid).toBe(pickedOid);
    release();
    await expect
      .element(screen.getByText("Commits (200+)"))
      .toBeInTheDocument();
    expect(skips.filter((skip) => skip.startsWith("moved"))).toEqual([
      "moved 0",
    ]);
    expect(picked.element().textContent).toBe(pickedText);
    await expect.element(picked).toBeInViewport();
  });
});

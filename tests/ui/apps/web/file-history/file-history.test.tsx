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

const movedHead = "b".repeat(40);

async function fixture() {
  const diffs = vi.fn((command: InspectCommitDiff) => changeDiff(command.path));
  const skips: string[] = [];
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
      const { path, skip, limit } = command;
      const moved = command.head === movedHead;
      skips.push(`${moved ? "moved " : ""}${skip}`);
      if (moved) await held;
      const history = [
        ...(moved
          ? [fileHistoryEntry({ oid: movedHead, path, subject: "New change" })]
          : []),
        ...(histories[path] ?? []),
      ];
      return {
        entries: history.slice(skip, skip + limit),
        complete: history.length <= skip + limit,
      };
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
                <CommitInspection
                  scope={{
                    repositoryId: scope.repositoryId,
                    worktreePath: scope.worktreePath,
                  }}
                  connected
                  writable
                />
              ),
              history: (
                <RepositoryScopeProvider scope={scope}>
                  <FileHistoryPanel />
                </RepositoryScopeProvider>
              ),
            }}
          />
        </WorkspacePanel.Group>
      </TestWorkspacePanel>
    </div>,
    { environment: { requests }, queryClient },
  );
  const openHistory = async (path: string) => {
    await screen
      .getByRole("tab", { name: "Commit details", exact: true })
      .click();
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
  return { screen, diffs, skips, openHistory, moveHead };
}

describe("file history", () => {
  it("opens a tab per file, follows renames into the diff and reuses an open tab", async () => {
    const { screen, diffs, openHistory } = await fixture();

    await openHistory("src/app.ts");
    const tab = screen.getByRole("tab", { name: "app.ts", exact: true });
    await expect.element(tab).toHaveAttribute("aria-selected", "true");
    await expect.element(tab).toHaveFocus();
    await expect.element(screen.getByText("3 commits in")).toBeInTheDocument();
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
      .element(screen.getByRole("tab", { name: "notes.md", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await openHistory("src/app.ts");

    await expect
      .element(screen.getByRole("tab", { name: "app.ts", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    expect(
      screen
        .getByRole("tab")
        .elements()
        .map((tab) => tab.textContent),
    ).toEqual(["Commit details", "app.ts", "notes.md"]);
  });
  it("renders only the visible commits and reads one more page at a time", async () => {
    const { screen, skips, openHistory } = await fixture();

    await openHistory("src/long.ts");
    const list = screen.getByRole("listbox", { name: "Commits" });
    await expect
      .element(screen.getByText("100+ commits in"))
      .toBeInTheDocument();
    expect(list.getByRole("option").elements().length).toBeLessThan(100);
    await list.getByRole("option", { name: /Change 0/ }).click();
    await userEvent.keyboard("{End}");
    await expect
      .element(screen.getByText("200+ commits in"))
      .toBeInTheDocument();
    await userEvent.keyboard("{End}");

    await expect
      .element(screen.getByText("250 commits in"))
      .toBeInTheDocument();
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
  it("keeps showing the history while a moved HEAD is read and starts again from its first page", async () => {
    const { screen, skips, openHistory, moveHead } = await fixture();
    await openHistory("src/long.ts");
    const list = screen.getByRole("listbox", { name: "Commits" });
    await list.getByRole("option", { name: /Change 0/ }).click();
    await userEvent.keyboard("{End}");
    await expect
      .element(screen.getByText("200+ commits in"))
      .toBeInTheDocument();
    await userEvent.keyboard("{End}");
    await userEvent.keyboard("{ArrowUp>49/}");

    const release = moveHead();
    await expect.poll(() => skips).toContain("moved 0");

    await expect.element(list.getByRole("option").first()).toBeVisible();
    await expect
      .element(screen.getByText("Loading history…"))
      .not.toBeInTheDocument();
    release();
    await expect
      .element(screen.getByText("200+ commits in"))
      .toBeInTheDocument();
    expect(skips.filter((skip) => skip.startsWith("moved"))).toEqual([
      "moved 0",
      "moved 100",
    ]);
    expect(
      document.getElementById(
        list.element().getAttribute("aria-activedescendant") ?? "",
      )?.textContent,
    ).toContain("New change");
  });
});

import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  commitInspection,
  mainPath,
  repositoryChanges,
  repositoryRefs,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import {
  historyOid,
  linearHistory,
  storeHistory,
} from "#tests-support/history.ts";
import { render } from "#tests-support/render.tsx";
import { RepositoryWorkspace } from "#web/app/workspace/repository-workspace.tsx";
import {
  ExperimentalSettings,
  saveNewUi,
} from "#web/features/new-ui/new-ui.tsx";
import { WorkspacePanel } from "#web/features/workspace-panel/workspace-panel.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

beforeEach(() => localStorage.clear());
afterEach(() => saveNewUi(false));

const screens = page.getByRole("navigation", { name: "Screens" });
const details = page.getByRole("complementary", { name: "Details" });
const graph = page.getByRole("grid", { name: "Commit history" });
const editor = page.getByRole("region", { name: "Commit editor" });

describe("screens", () => {
  it("replaces the interface when New UI is turned on and brings it back when turned off", async () => {
    await renderWorkspace(<ExperimentalSettings />);
    const uncommitted = graph.getByRole("row", { name: /uncommitted/i });
    await expect.element(uncommitted).toBeVisible();
    await expect.element(screens).not.toBeInTheDocument();

    await page.getByRole("switch", { name: "New UI" }).click();

    await expect.element(screens).toBeVisible();
    await expect.element(uncommitted).not.toBeInTheDocument();

    await page.getByRole("switch", { name: "New UI" }).click();

    await expect.element(uncommitted).toBeVisible();
    await expect.element(screens).not.toBeInTheDocument();
  });

  it("keeps the selected commit while visiting Changes", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect.element(details).toMatchTextContent("Inspected 1");

    await screens.getByRole("button", { name: /^Changes/ }).click();
    await expect.element(editor).toBeVisible();
    await expect.element(graph).not.toBeInTheDocument();

    await screens.getByRole("button", { name: "Commits" }).click();
    await expect.element(details).toMatchTextContent("Inspected 1");
    await expect.element(editor).not.toBeInTheDocument();
  });

  it("shows the next commit as the selection moves through the graph", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    await expect.element(details).toMatchTextContent("Inspected 0");

    await userEvent.keyboard("{ArrowDown}");

    await expect.element(details).toMatchTextContent("Inspected 1");
  });

  it("stays on Commits when the last details tab closes and reopens the same commit", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await screens.getByRole("button", { name: /^Changes/ }).click();
    await screens.getByRole("button", { name: "Commits" }).click();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();

    await details.getByRole("button", { name: /^Close/ }).click();

    await expect.element(details).not.toBeInTheDocument();
    await expect.element(graph).toHaveFocus();
    await expect
      .element(page.getByRole("button", { name: "Open tab" }))
      .toBeVisible();

    await graph.getByRole("row", { name: /^Commit 0,/ }).click();

    await expect.element(details).toMatchTextContent("Inspected 0");
  });

  it("keeps moving through the graph when a selection reopens the details", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    await details.getByRole("button", { name: /^Close/ }).click();
    await expect.element(details).not.toBeInTheDocument();
    await expect.element(graph).toHaveFocus();

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(details).toMatchTextContent("Inspected 1");
    await userEvent.keyboard("{ArrowDown}");

    await expect.element(details).toMatchTextContent("Inspected 2");
    await expect.element(graph).toHaveFocus();
  });

  it("keeps a changed file in view when the details are made as small as possible", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    const file = details.getByRole("button", { name: "src/changed.ts" });
    await expect.element(file).toBeVisible();

    const handle = page.getByRole("separator", { name: "Resize details" });
    (handle.element() as HTMLElement).focus();
    await userEvent.keyboard("{End}");

    await expect.element(file).toBeInViewport({ ratio: 1 });
  });

  it("keeps focus in the search box when Enter leaves Changes and reopens the details", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    await details.getByRole("button", { name: /^Close/ }).click();
    await screens.getByRole("button", { name: /^Changes/ }).click();
    const search = page.getByRole("searchbox", { name: "Search history" });
    await search.fill("Commit 1");
    await expect
      .element(page.getByRole("region", { name: "Search matches" }))
      .toBeVisible();

    await userEvent.keyboard("{Enter}");

    await expect.element(details).toMatchTextContent("Inspected 1");
    await expect.element(search).toHaveFocus();
  });
});

async function renderWorkspace(settings: ReactNode = null) {
  const environmentId = crypto.randomUUID();
  const repositoryId = crypto.randomUUID();
  const oid = historyOid(0);
  await storeHistory(environmentId, repositoryId, linearHistory(3), [
    { name: "main", oid, type: "branch" },
  ]);
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () =>
      repositoryRefs({
        repositoryId,
        branches: [{ name: "main", target: oid, worktreePath: mainPath }],
        worktrees: [
          { head: { branch: "main", commit: oid }, main: true, path: mainPath },
        ],
      }),
    ),
    respond(RepositoryChangesApi.read, () =>
      repositoryChanges({ head: oid, unstaged: [changedFile("a.txt")] }),
    ),
    respond(RepositoryChangesApi.diff, ({ path }) => changeDiff(path)),
    respond(CommitInspectionApi.inspect, (command) =>
      commitInspection({
        oid: command.oid,
        files: [changedFile("src/changed.ts")],
        message: `Inspected ${[0, 1, 2].findIndex((index) => historyOid(index) === command.oid)}`,
      }),
    ),
  );
  await render(
    <div style={{ height: 720, width: 1280 }}>
      <RepositoryScopeProvider
        scope={repositoryScope({
          repositoryId,
          logicalRepositoryId: repositoryId,
        })}
      >
        <WorkspacePanel.Sessions
          environment={{
            environmentId,
            connected: true,
            writable: true,
            visible: true,
          }}
        >
          <RepositoryWorkspace />
        </WorkspacePanel.Sessions>
      </RepositoryScopeProvider>
      {settings}
    </div>,
    { environment: { environmentId, requests } },
  );
}

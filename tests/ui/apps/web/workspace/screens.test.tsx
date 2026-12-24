import { type ReactNode, useState } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryStashesApi } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  commitInspection,
  fetchStatus,
  mainPath,
  repositoryChanges,
  repositoryRefs,
  repositoryScope,
  repositoryStash,
  topicPath,
  upstream,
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
import { openRepositoryHistory } from "#web/features/repository-history/repository-history.ts";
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
    await renderWorkspace({ settings: <ExperimentalSettings /> });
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

  it("shows a stash on the screen it was opened from and the changes once it is applied", async () => {
    saveNewUi(true);
    await renderWorkspace();
    const stash = page.getByRole("region", { name: "Stash" });
    const row = page.getByRole("treeitem", { name: /Try larger limits/ });
    const changes = screens.getByRole("button", { name: /^Changes/ });
    await changes.click();
    await expect.element(editor).toBeVisible();
    await page.getByRole("treeitem", { name: /^Stashes/ }).click();

    await row.click();
    await expect.element(stash).toBeVisible();
    await expect.element(changes).toHaveAttribute("aria-current", "page");
    await expect.element(editor).not.toBeInTheDocument();
    await stash.getByRole("button", { name: "Close stash" }).click();
    await expect.element(stash).not.toBeInTheDocument();
    await expect.element(editor).toBeVisible();
    await row.click();
    await changes.click();
    await expect.element(editor).toBeVisible();

    await row.click();
    await stash.getByRole("button", { name: "Apply" }).click();
    await expect.element(stash).not.toBeInTheDocument();
    await expect.element(editor).toBeVisible();

    await screens.getByRole("button", { name: "Commits" }).click();
    await row.click();
    await expect
      .element(details.getByRole("region", { name: "Stash" }))
      .toBeVisible();
    await expect.element(graph).toBeVisible();
  });

  it("stays on the same screen in another worktree of the project", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await expect.element(details).toBeVisible();
    await screens.getByRole("button", { name: /^Changes/ }).click();
    await expect.element(editor).toBeVisible();

    await switchWorktree("topic");
    await expect
      .element(page.getByRole("button", { name: "Worktree topic" }))
      .toBeVisible();
    await expect.element(editor).toBeVisible();

    await screens.getByRole("button", { name: "Commits" }).click();
    await switchWorktree("repo");
    await expect
      .element(page.getByRole("button", { name: "Worktree repo" }))
      .toBeVisible();
    await expect.element(graph).toBeVisible();
    await expect.element(details).toMatchTextContent(/Inspected \d/);
  });

  it("hides the details while the history cache is cleared and opens them again after", async () => {
    saveNewUi(true);
    const { environmentId, repositoryId, unmount } = await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect.element(details).toMatchTextContent("Inspected 1");
    const history = openRepositoryHistory({
      environmentId,
      repositoryId,
      logicalRepositoryId: repositoryId,
    });
    onTestFinished(() => history.close());

    await history.ask({ _tag: "Storage", action: "clear" });

    await expect
      .element(page.getByText("This project's history was cleared."))
      .toBeVisible();
    await expect.element(details).not.toBeInTheDocument();
    await screens.getByRole("button", { name: /^Changes/ }).click();
    await screens.getByRole("button", { name: "Commits" }).click();
    await expect.element(graph).toBeVisible();
    await expect.element(details).not.toBeInTheDocument();

    await unmount();
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();

    await expect.element(details).toMatchTextContent("Inspected 1");
  });

  it("opens Changes in a repository without commits until another screen is chosen", async () => {
    saveNewUi(true);
    await renderWorkspace({ unborn: true });
    await expect.element(editor).toBeVisible();

    await screens.getByRole("button", { name: "Commits" }).click();

    await expect.element(graph).toBeVisible();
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

  it("keeps the details closed until a commit is opened on purpose", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();

    await details.getByRole("button", { name: /^Close/ }).click();

    await expect.element(details).not.toBeInTheDocument();
    await expect.element(graph).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await screens.getByRole("button", { name: /^Changes/ }).click();
    await expect.element(editor).toBeVisible();
    await screens.getByRole("button", { name: "Commits" }).click();
    const second = graph.getByRole("row", { name: /^Commit 1,/ });
    await expect.element(second).toHaveAttribute("aria-selected", "true");
    await expect.element(details).not.toBeInTheDocument();

    await second.dblClick();

    await expect.element(details).toMatchTextContent("Inspected 1");
    await graph.getByRole("row", { name: /^Commit 2,/ }).click();
    await expect.element(details).toMatchTextContent("Inspected 2");
  });

  it("expands the details over the graph and brings the graph back", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    const height = () => details.element().getBoundingClientRect().height;
    await expect.element(details).toBeVisible();
    const before = height();

    await page.getByRole("separator", { name: "Resize details" }).dblClick();

    await expect.element(graph).not.toBeInTheDocument();
    expect(height()).toBeGreaterThan(before * 1.5);
    await details.getByRole("button", { name: "Restore details" }).click();
    await expect.element(graph).toBeVisible();
    expect(height()).toBeCloseTo(before, 0);

    await details.getByRole("button", { name: "Expand details" }).click();
    await expect.element(graph).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(graph).toHaveFocus();
  });

  it("moves the keyboard to expanded details when Commits opens with its key", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    await details.getByRole("button", { name: "Expand details" }).click();
    await userEvent.keyboard(withMod("e"));
    await expect.element(editor).toBeVisible();

    await userEvent.keyboard(withMod("g"));

    await expect.element(details).toHaveFocus();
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

  it("keeps focus in the search box when Enter leaves Changes and shows the details", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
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

  it("keeps the branch picker as wide as the sidebar in the next project", async () => {
    saveNewUi(true);
    const first = await renderWorkspace();
    const start = sidebarWidth();
    page
      .getByRole("separator", { name: "Resize branches sidebar" })
      .element()
      .focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await expect.poll(sidebarWidth).toBeGreaterThan(start);
    const resized = sidebarWidth();
    await expect.poll(pickerOverhang).toBeLessThan(12);
    await first.unmount();

    await renderWorkspace();

    await expect.poll(sidebarWidth).toBeCloseTo(resized, 0);
    expect(pickerOverhang()).toBeLessThan(12);
  });

  it("hides the branches with the keyboard and keeps them hidden", async () => {
    saveNewUi(true);
    const first = await renderWorkspace();
    const branches = page.getByRole("navigation", { name: "Branches" });
    await expect.element(branches).toBeVisible();

    await userEvent.keyboard(withMod("b"));
    await expect.element(branches).not.toBeInTheDocument();
    await first.unmount();

    await renderWorkspace();
    await expect
      .element(screens.getByRole("button", { name: /^Changes/ }))
      .toBeVisible();
    await expect.element(branches).not.toBeInTheDocument();

    await page.getByRole("button", { name: "Show branches" }).click();
    await expect.element(branches).toBeVisible();
  });

  it("switches screens and opens the branch picker with the keyboard, but not from a field or an open dialog", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await expect.element(graph).toBeVisible();

    await userEvent.keyboard(withMod("e"));
    await expect.element(editor).toBeVisible();
    await editor.getByRole("textbox", { name: "Commit subject" }).click();
    await userEvent.keyboard(withMod("g"));
    await expect.element(editor).toBeVisible();

    await screens.getByRole("button", { name: /^Changes/ }).click();
    await userEvent.keyboard(withMod("g"));
    await expect.element(graph).toHaveFocus();

    await userEvent.keyboard(withMod("k"));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard(withMod("e"));
    await userEvent.keyboard("{Control>}{Shift>}[Backquote]{/Shift}{/Control}");
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect
      .element(page.getByRole("region", { name: "Terminal" }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(graph).toBeVisible();
  });

  it("opens Changes with the keyboard in the current interface and leaves the other keys alone", async () => {
    await renderWorkspace();
    await expect.element(graph).toBeVisible();

    await userEvent.keyboard(withMod("k"));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await userEvent.keyboard(withMod("e"));

    await expect.element(editor).toBeVisible();
  });

  it("keeps the whole top bar inside a phone-sized window", async () => {
    saveNewUi(true);
    await renderWorkspace({ width: 340 });
    await expect
      .element(page.getByRole("button", { name: /^Push/ }).first())
      .toBeVisible();

    await expect
      .poll(
        () =>
          page
            .getByRole("button", { name: "Show terminal" })
            .element()
            .getBoundingClientRect().right,
      )
      .toBeLessThanOrEqual(340);
  });
});

async function switchWorktree(name: string) {
  await page.getByRole("button", { name: /^Worktree / }).click();
  await page.getByRole("option", { name: new RegExp(`^${name},`) }).click();
}

function WorktreeScope({
  children,
  repositoryId,
}: {
  readonly children: ReactNode;
  readonly repositoryId: string;
}) {
  const [worktreePath, switchWorktree] = useState<string>(mainPath);
  return (
    <RepositoryScopeProvider
      scope={repositoryScope({
        repositoryId,
        logicalRepositoryId: repositoryId,
        worktreePath,
        switchWorktree,
      })}
    >
      {children}
    </RepositoryScopeProvider>
  );
}

function withMod(key: string) {
  return navigator.platform.startsWith("Mac")
    ? `{Meta>}${key}{/Meta}`
    : `{Control>}${key}{/Control}`;
}

function sidebarWidth() {
  return screens.element().getBoundingClientRect().right;
}

function pickerOverhang() {
  const picker = page.getByRole("button", { name: "Branch main" }).element();
  return Math.abs(picker.getBoundingClientRect().right - sidebarWidth());
}

async function renderWorkspace({
  settings = null,
  width = 1280,
  unborn = false,
}: {
  readonly settings?: ReactNode;
  readonly width?: number;
  readonly unborn?: boolean;
} = {}) {
  const environmentId = crypto.randomUUID();
  const repositoryId = crypto.randomUUID();
  const oid = historyOid(10);
  await storeHistory(
    environmentId,
    repositoryId,
    linearHistory(13)
      .slice(10)
      .map((commit, index) => ({ ...commit, subject: `Commit ${index}` })),
    [{ name: "main", oid, type: "branch" }],
  );
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () =>
      repositoryRefs({
        repositoryId,
        branches: unborn
          ? []
          : [
              {
                name: "main",
                target: oid,
                upstream: upstream("origin/main", { ahead: 2 }),
                worktreePath: mainPath,
              },
            ],
        remoteProviders: [{ remote: "origin", provider: "git" }],
        worktrees: [
          {
            head: { branch: "main", commit: unborn ? "0".repeat(40) : oid },
            main: true,
            path: mainPath,
          },
          {
            head: { branch: "topic", commit: oid },
            main: false,
            path: topicPath,
          },
        ],
      }),
    ),
    respond(RepositoryPullApi.fetchStatus, async () => fetchStatus()),
    respond(RepositoryChangesApi.read, () =>
      repositoryChanges({ head: oid, unstaged: [changedFile("a.txt")] }),
    ),
    respond(RepositoryChangesApi.diff, ({ path }) => changeDiff(path)),
    respond(RepositoryStashesApi.list, () => ({
      stashes: [repositoryStash()],
      truncated: false,
    })),
    respond(RepositoryStashesApi.contents, () => ({
      base: oid,
      files: [],
      truncated: false,
      untracked: null,
    })),
    respond(RepositoryStashesApi.apply, () => ({ conflicts: 0 })),
    respond(CommitInspectionApi.inspect, (command) =>
      commitInspection({
        oid: command.oid,
        files: [changedFile("src/changed.ts")],
        message: `Inspected ${[10, 11, 12].findIndex((index) => historyOid(index) === command.oid)}`,
      }),
    ),
  );
  const screen = await render(
    <div style={{ height: 720, width }}>
      <WorktreeScope repositoryId={repositoryId}>
        <WorkspacePanel.Sessions
          environment={{
            environmentId,
            connected: true,
            writable: true,
            visible: true,
          }}
        >
          <RepositoryWorkspace
            onRemoved={() => {}}
            repositoryName="rebase-test"
          />
        </WorkspacePanel.Sessions>
      </WorktreeScope>
      {settings}
    </div>,
    { environment: { environmentId, requests } },
  );
  return { ...screen, environmentId, repositoryId };
}

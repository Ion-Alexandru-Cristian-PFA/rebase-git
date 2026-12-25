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
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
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
  conflictedRebase,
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
import { availableCommands } from "#web/features/commands/commands.ts";
import {
  ExperimentalSettings,
  saveNewUi,
} from "#web/features/new-ui/new-ui.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import { openRepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { WorkspacePanel } from "#web/features/workspace-panel/workspace-panel.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

beforeEach(() => localStorage.clear());
afterEach(() => saveNewUi(false));

const changes = page.getByRole("button", { name: /^Changes/ });
const branches = page.getByRole("navigation", { name: "Branches" });
const details = page.getByRole("complementary", { name: "Details" });
const graph = page.getByRole("grid", { name: "Commit history" });
const editor = page.getByRole("region", { name: "Commit editor" });

describe("screens", () => {
  it("replaces the interface when New UI is turned on and brings it back when turned off", async () => {
    await renderWorkspace({ settings: <ExperimentalSettings /> });
    const uncommitted = graph.getByRole("row", { name: /uncommitted/i });
    await expect.element(uncommitted).toBeVisible();
    await expect.element(changes).not.toBeInTheDocument();

    await page.getByRole("heading", { name: "New UI" }).click({ force: true });

    await expect.element(changes).toBeVisible();
    await expect.element(uncommitted).not.toBeInTheDocument();

    await page.getByRole("switch", { name: "New UI" }).click();

    await expect.element(uncommitted).toBeVisible();
    await expect.element(changes).not.toBeInTheDocument();
  });

  it("keeps the selected commit while visiting Changes", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect.element(details).toMatchTextContent("Inspected 1");

    await changes.click();
    await expect.element(editor).toBeVisible();
    const row = graph.getByRole("row", { name: /^Commit 1,/ });
    await expect.element(row).toHaveAttribute("aria-selected", "false");

    await userEvent.keyboard(withMod("g"));
    await expect.element(row).toHaveAttribute("aria-selected", "true");
    await expect.element(details).toMatchTextContent("Inspected 1");
    await expect.element(editor).not.toBeInTheDocument();
  });

  it("shows the tip of a branch clicked while Changes is open", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await showBranches();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();
    await changes.click();
    await expect.element(editor).toBeVisible();

    await page.getByRole("treeitem", { name: /^main/ }).click();

    await expect
      .element(graph.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "true");
    await expect.element(details).toMatchTextContent("Inspected 0");
  });

  it("shows a stash in place of Changes and the changes once it is applied", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await showBranches();
    const stash = details.getByRole("region", { name: "Stash" });
    const row = page.getByRole("treeitem", { name: /Try larger limits/ });
    await changes.click();
    await expect.element(editor).toBeVisible();
    await page.getByRole("treeitem", { name: /^Stashes/ }).click();

    await row.click();
    await expect.element(stash).toBeVisible();
    await expect.element(editor).not.toBeInTheDocument();
    await expect.element(changes).not.toHaveAttribute("aria-current");

    await stash.getByRole("button", { name: "Apply" }).click();
    await expect.element(editor).toBeVisible();
    await expect.element(changes).toHaveAttribute("aria-current", "true");
    await expect.element(stash).not.toBeInTheDocument();
  });

  it("shows a stash in place of the commit and the commit again once it is clicked", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await showBranches();
    const commit = graph.getByRole("row", { name: /^Commit 1,/ });
    const stash = details.getByRole("region", { name: "Stash" });
    await commit.click();
    await page.getByRole("treeitem", { name: /^Stashes/ }).click();
    await page.getByRole("treeitem", { name: /Try larger limits/ }).click();
    await expect.element(stash).toBeVisible();
    await expect.element(commit).toHaveAttribute("aria-selected", "false");
    await expect
      .element(details.getByRole("tab", { name: "Commit" }))
      .not.toBeInTheDocument();

    await commit.click();

    await expect.element(details).toMatchTextContent("Inspected 1");
    await expect.element(commit).toHaveAttribute("aria-selected", "true");
    await expect.element(stash).not.toBeInTheDocument();
  });

  it("keeps showing Changes or the commit in another worktree of the project", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await expect.element(details).toBeVisible();
    await changes.click();
    await expect.element(editor).toBeVisible();

    await switchWorktree("topic");
    await expect
      .element(page.getByRole("button", { name: "Worktree topic" }))
      .toBeVisible();
    await expect.element(editor).toBeVisible();

    await userEvent.keyboard(withMod("g"));
    await switchWorktree("Main worktree");
    await expect
      .element(page.getByRole("button", { name: "Main worktree" }))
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

    await expect.element(page.getByText("History cleared")).toBeVisible();
    await expect.element(details).not.toBeInTheDocument();
    await changes.click();
    await userEvent.keyboard(withMod("g"));
    await expect.element(graph).toBeVisible();
    await expect.element(details).not.toBeInTheDocument();

    await unmount();
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();

    await expect.element(details).toMatchTextContent("Inspected 1");
  });

  it("opens Changes in a repository without commits until the graph is chosen", async () => {
    saveNewUi(true);
    await renderWorkspace({ unborn: true });
    await expect.element(editor).toBeVisible();

    await userEvent.keyboard(withMod("g"));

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

  it("moves between Changes and the commits with the arrow keys", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();

    await userEvent.keyboard("{ArrowUp}");
    await expect.element(changes).toHaveFocus();
    await expect.element(editor).toBeVisible();

    await graph.getByRole("row", { name: /^Commit 2,/ }).click();
    await changes.click();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(graph).toHaveFocus();
    await expect.element(details).toMatchTextContent("Inspected 0");
  });

  it("keeps the details closed until a commit is opened on purpose", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();

    await page.getByRole("button", { name: "Hide details" }).click();

    await expect.element(details).not.toBeInTheDocument();
    await userEvent.keyboard(withMod("g"));
    await userEvent.keyboard("{ArrowDown}");
    await changes.click();
    await expect.element(editor).toBeVisible();
    await userEvent.keyboard(withMod("g"));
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
    const width = () => details.element().getBoundingClientRect().width;
    await expect.element(details).toBeVisible();
    const before = width();

    await page.getByRole("separator", { name: "Resize details" }).dblClick();

    await expect.element(graph).not.toBeInTheDocument();
    expect(width()).toBeGreaterThan(before * 1.3);
    await details.getByRole("button", { name: "Show commit graph" }).click();
    await expect.element(graph).toBeVisible();
    expect(width()).toBeCloseTo(before, 0);

    await details.getByRole("button", { name: "Expand details" }).click();
    await expect.element(graph).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(graph).toHaveFocus();
  });

  it("expands Changes over the graph and brings the graph back with Escape", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await changes.click();
    await expect.element(editor).toBeVisible();

    await page.getByRole("button", { name: "Expand changes" }).click();
    await expect.element(graph).not.toBeInTheDocument();
    await expect.element(editor).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect.element(graph).toBeVisible();
    await expect.element(editor).toBeVisible();
  });

  it("hides Changes and shows it again in place of the commit", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();
    await changes.click();
    await expect.element(editor).toBeVisible();

    await userEvent.keyboard("{Control>}{Alt>}b{/Alt}{/Control}");
    await expect.element(editor).not.toBeInTheDocument();
    await expect.element(details).not.toBeInTheDocument();

    await page.getByRole("button", { name: "Show details" }).click();
    await expect.element(editor).toBeVisible();
  });

  it("uncovers the graph from expanded details with its shortcut", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    await details.getByRole("button", { name: "Expand details" }).click();
    await expect.element(graph).not.toBeInTheDocument();

    await userEvent.keyboard(withMod("g"));

    await expect.element(graph).toHaveFocus();
    await expect.element(details).toMatchTextContent("Inspected 0");
  });

  it("hides the details for the whole graph until they are asked for again", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    await expect.element(details).toMatchTextContent("Inspected 0");

    await userEvent.keyboard("{Control>}{Alt>}b{/Alt}{/Control}");
    await expect.element(details).not.toBeInTheDocument();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect.element(details).not.toBeInTheDocument();

    await userEvent.keyboard("{Control>}{Alt>}b{/Alt}{/Control}");
    await expect.element(details).toMatchTextContent("Inspected 1");
  });

  it("keeps the open tabs while the details are hidden", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await showBranches();
    const stash = details.getByRole("region", { name: "Stash" });
    await page.getByRole("treeitem", { name: /^Stashes/ }).click();
    await page.getByRole("treeitem", { name: /Try larger limits/ }).click();
    await expect.element(stash).toBeVisible();

    await userEvent.keyboard("{Control>}{Alt>}b{/Alt}{/Control}");
    await expect.element(details).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Show details" }).click();

    await expect.element(stash).toBeVisible();
  });

  it("brings the graph back with Escape from an expanded stash", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await showBranches();
    const stash = details.getByRole("region", { name: "Stash" });
    await page.getByRole("treeitem", { name: /^Stashes/ }).click();
    await page.getByRole("treeitem", { name: /Try larger limits/ }).click();
    await details.getByRole("button", { name: "Expand details" }).click();
    await expect.element(graph).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    await expect.element(graph).toBeVisible();
    await expect.element(stash).toBeVisible();
  });

  it("offers the actions of the shown commit beside its title", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect.element(details).toMatchTextContent("Inspected 1");

    await details.getByRole("button", { name: "Commit actions" }).click();

    await expect
      .element(page.getByRole("menuitem", { name: "Create" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("menuitem", { name: /^Browse worktree files/ }))
      .toBeVisible();
  });

  it("starts a commit from the graph with the Commit command", async () => {
    saveNewUi(true);
    await renderWorkspace();
    const commit = () =>
      availableCommands().find(({ label }) => label === "Commit…");
    await expect.poll(commit).toBeDefined();

    commit()?.run();

    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toHaveFocus();
  });

  it("goes to the button that continues a rebase from the graph with its command", async () => {
    saveNewUi(true);
    await renderWorkspace({
      operation: respond(RepositoryOperationsApi.read, () =>
        conflictedRebase({
          unresolvedPaths: [],
          actions: [{ action: "continue", enabled: true, reason: null }],
        }),
      ),
    });
    const goOn = () =>
      availableCommands().find(({ label }) => label === "Continue rebase…");
    await changes.click();
    await expect
      .element(page.getByRole("button", { name: "Continue rebase" }))
      .toBeVisible();
    expect(goOn()).toBeUndefined();
    await userEvent.keyboard(withMod("g"));
    await expect.poll(goOn).toBeDefined();

    goOn()?.run();

    await expect
      .element(page.getByRole("button", { name: "Continue rebase" }))
      .toHaveFocus();
  });

  it("keeps focus in the search box when Enter leaves Changes and shows the details", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await graph.getByRole("row", { name: /^Commit 0,/ }).click();
    await changes.click();
    const search = page.getByRole("searchbox", { name: "Search history" });
    await search.fill("Commit 1");
    await expect
      .element(page.getByRole("region", { name: "Search matches" }))
      .toBeVisible();

    await userEvent.keyboard("{Enter}");

    await expect.element(details).toMatchTextContent("Inspected 1");
    await expect.element(search).toHaveFocus();
  });

  it("goes back to the changed files with Escape after a click into the search", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await changes.click();
    await expect.element(editor).toBeVisible();
    await page.getByRole("searchbox", { name: "Search history" }).click();

    await userEvent.keyboard("{Escape}{Escape}");

    await expect
      .poll(() =>
        document.activeElement?.closest("section")?.getAttribute("aria-label"),
      )
      .toBe("Unstaged files");
  });

  it("keeps the branch picker as wide as the sidebar in the next project", async () => {
    saveNewUi(true);
    const first = await renderWorkspace();
    await showBranches();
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

  it("toggles the branches with the keyboard and keeps them shown", async () => {
    saveNewUi(true);
    const first = await renderWorkspace();
    await showBranches();
    await userEvent.keyboard(withMod("b"));
    await expect.element(branches).not.toBeInTheDocument();

    await userEvent.keyboard(withMod("b"));
    await expect.element(branches).toBeVisible();
    await first.unmount();

    await renderWorkspace();
    await expect.element(branches).toBeVisible();

    await page.getByRole("button", { name: "Hide branches" }).click();
    await expect.element(branches).not.toBeInTheDocument();
  });

  it("collapses the branches in a narrow window and brings them back in a wide one", async () => {
    saveNewUi(true);
    const { container } = await renderWorkspace();
    const workspace = container.firstElementChild as HTMLElement;
    await showBranches();

    workspace.style.width = "900px";
    await expect.element(branches).not.toBeInTheDocument();
    await showBranches();
    await page.getByRole("button", { name: "Hide branches" }).click();
    await expect.element(branches).not.toBeInTheDocument();

    workspace.style.width = "2200px";
    await expect.element(branches).toBeVisible();
  });

  it("goes to the current file with the keyboard when its section is closed", async () => {
    saveNewUi(true);
    await renderWorkspace({ width: 1440 });
    await changes.click();
    const file = page.getByRole("button", {
      name: "Unstaged a.txt",
      exact: true,
    });
    await file.click();
    await page.getByRole("button", { name: "Collapse unstaged" }).click();
    await expect.element(file).not.toBeInTheDocument();

    await userEvent.keyboard(withMod("e"));

    await expect.element(file).toHaveFocus();
  });

  it("moves between Changes and the graph and opens the branch picker with the keyboard, also while typing, but not under an open dialog", async () => {
    saveNewUi(true);
    await renderWorkspace({ width: 1440 });
    await expect.element(graph).toBeVisible();

    await userEvent.keyboard(withMod("e"));
    await expect
      .element(
        page.getByRole("button", { name: "Unstaged a.txt", exact: true }),
      )
      .toHaveFocus();
    await editor.getByRole("textbox", { name: "Commit subject" }).click();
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

  it("goes from an open question to the graph and back with the graph's keys", async () => {
    saveNewUi(true);
    await renderWorkspace({
      settings: (
        <ConfirmNotice
          action="Delete"
          onCancel={() => undefined}
          onConfirm={() => undefined}
          title="Delete topic?"
        />
      ),
    });
    const cancel = page
      .getByRole("alertdialog", { name: "Delete topic?" })
      .getByRole("button", { name: "Cancel" });
    await expect.element(cancel).toHaveFocus();
    await expect.element(graph).toBeVisible();

    await userEvent.keyboard(withMod("g"));
    await expect.element(graph).toHaveFocus();

    await userEvent.keyboard(withMod("g"));
    await expect.element(cancel).toHaveFocus();
  });

  it("opens any stash by typing its name after >", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await expect.element(graph).toBeVisible();
    const open = page.getByRole("option", { name: /^Open stash/ });

    await userEvent.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");
    await expect
      .element(page.getByRole("option", { name: /^Apply/ }))
      .toBeVisible();
    await expect.element(open).not.toBeInTheDocument();
    await userEvent.keyboard("older");
    await expect.element(open).toMatchTextContent(/Older idea/);
    await userEvent.keyboard("{Enter}");

    await expect
      .element(page.getByRole("region", { name: "Stash" }))
      .toMatchTextContent(/Older idea/);
  });

  it("runs a command found by typing after >", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await expect.element(graph).toBeVisible();
    const commands = page.getByRole("listbox", { name: "Commands" });
    const typed = page.getByRole("combobox");

    await userEvent.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");
    await expect.element(typed).toHaveValue(">");
    await userEvent.keyboard("files");
    await expect
      .element(commands.getByRole("option"))
      .toHaveTextContent("Browse worktree files");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(details.getByRole("tab", { name: /^Files/ }))
      .toBeVisible();

    await userEvent.keyboard(withMod("k"));
    await typed.fill(">changes");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(
        page.getByRole("button", { name: "Unstaged a.txt", exact: true }),
      )
      .toHaveFocus();
  });

  it("applies the stash that is open and otherwise the latest one from the commands", async () => {
    saveNewUi(true);
    await renderWorkspace();
    await expect.element(graph).toBeVisible();
    const apply = page.getByRole("option", { name: /^Apply/ });

    await userEvent.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");
    await expect.element(apply).toMatchTextContent(/Try larger limits/);
    await userEvent.keyboard("{Escape}");
    await showBranches();
    await page.getByRole("treeitem", { name: /^Stashes/ }).click();
    await page.getByRole("treeitem", { name: /Older idea/ }).click();
    await expect
      .element(page.getByRole("region", { name: "Stash" }))
      .toBeVisible();
    await userEvent.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");

    await expect.element(apply).toMatchTextContent(/Older idea/);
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

async function showBranches() {
  const toggle = page.getByRole("button", { name: /^(Show|Hide) branches$/ });
  await expect.element(toggle).toBeVisible();
  if (toggle.element().getAttribute("aria-expanded") === "false")
    await toggle.click();
  await expect.element(branches).toBeVisible();
}

async function switchWorktree(name: string) {
  await page.getByRole("button", { name: /^(Main w|W)orktree/ }).click();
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
  return branches.element().getBoundingClientRect().right;
}

function pickerOverhang() {
  const picker = page.getByRole("button", { name: "Branch main" }).element();
  return Math.abs(picker.getBoundingClientRect().right - sidebarWidth());
}

async function renderWorkspace({
  settings = null,
  width = 1280,
  unborn = false,
  operation = idleOperation,
}: {
  readonly settings?: ReactNode;
  readonly width?: number;
  readonly unborn?: boolean;
  readonly operation?: typeof idleOperation;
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
    operation,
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
      stashes: [
        repositoryStash(),
        repositoryStash({ oid: "6".repeat(40), name: "Older idea" }),
      ],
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
        files: [changedFile("src/changed.ts"), changedFile("src/other.ts")],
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

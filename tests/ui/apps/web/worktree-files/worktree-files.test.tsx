import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { WorktreeFilesApi } from "#contracts/worktree-files/worktree-files.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  ignoreRule,
  repositoryChanges,
  worktreeEntry,
  worktreeText,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestPanel,
  TestPanelControls,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import { WorkspacePanelProvider } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { WorkspacePanelSessions } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";

const folders: Record<string, ReturnType<typeof worktreeEntry>[]> = {
  "": [
    worktreeEntry("node_modules", "folder", true),
    worktreeEntry("src", "folder"),
    worktreeEntry(".gitignore"),
    worktreeEntry("debug.log", "file", true),
    worktreeEntry("README.md"),
  ],
  src: [worktreeEntry("app.ts"), worktreeEntry("new.ts")],
};
const appSource = Array.from(
  { length: 120 },
  (_, index) => `export const line${index + 1} = ${index + 1};`,
).join("\n");

async function fixture(tabs: readonly string[] = ["files"]) {
  let listing = folders;
  const removed = new Set<string>();
  const listed = vi.fn((folder: string) => folder);
  const changesRead = vi.fn();
  const read = vi.fn((path: string) => path);
  const requests = fakeRequests(
    respond(WorktreeFilesApi.list, ({ folder }) => {
      listed(folder);
      if (removed.has(folder))
        throw rejected(
          repositoryRejected("GitFailed", "The folder could not be read."),
        );
      return { entries: listing[folder] ?? [], complete: true };
    }),
    respond(WorktreeFilesApi.read, ({ path }) => {
      read(path);
      return worktreeText(path === "src/app.ts" ? appSource : "# Readme\n");
    }),
    respond(WorktreeFilesApi.searchNames, ({ query }) => ({
      paths: ["src/new.ts", "src/app.ts"].filter((path) =>
        path.includes(query),
      ),
      complete: true,
    })),
    respond(WorktreeFilesApi.searchText, ({ query }) => ({
      matches: [
        { path: "src/app.ts", line: 90, text: `export const ${query} = 90;` },
      ],
      complete: true,
    })),
    respond(RepositoryChangesApi.read, () => {
      changesRead();
      return repositoryChanges({
        unstaged: [changedFile("src/app.ts"), changedFile("src/new.ts", "?")],
      });
    }),
    respond(RepositoryChangesApi.diff, ({ path }) => changeDiff(path)),
    respond(RepositoryChangesApi.ignoreRule, ({ path }) =>
      path === "debug.log" ? ignoreRule("*.log", 2) : null,
    ),
  );
  const panelScope = workspacePanelScope({ worktreePath: "/repos/project" });
  saveWorkspacePanel(panelScope, { tabs, active: "files", open: true });
  const changes = testChanges();
  const screen = await render(
    <div className="dark text-foreground" style={{ width: 1200, height: 650 }}>
      <WorkspacePanelSessions
        environment={{
          environmentId: "environment",
          connected: true,
          writable: true,
        }}
        repositoryIds={[panelScope.repositoryId]}
      >
        <WorkspacePanelProvider scope={panelScope}>
          <TestPanelControls />
          <TestPanel />
        </WorkspacePanelProvider>
      </WorkspacePanelSessions>
    </div>,
    { environment: { requests }, queryClient: changes.queryClient },
  );
  const row = (path: string) =>
    screen.getByRole("treeitem", {
      name: path.replace(/\/$/, "").split("/").at(-1) ?? path,
      exact: true,
    });
  const changed = () => changes.publish([panelScope.repositoryId], "Index");
  const remove = (name: string) => {
    removed.add(name);
    listing = {
      ...listing,
      "": (listing[""] ?? []).filter((entry) => entry.name !== name),
    };
    changed();
  };
  const watchedFolders = () =>
    changes.queryClient
      .getQueryCache()
      .findAll({ type: "active" })
      .filter(({ queryKey }) => queryKey.includes(WorktreeFilesApi.list._tag))
      .map(({ queryKey }) => (queryKey[4] as { folder: string }).folder);
  return {
    screen,
    listed,
    read,
    changesRead,
    changed,
    row,
    remove,
    watchedFolders,
  };
}

describe("worktree files", () => {
  it("loads folders as they open, marks changes and opens a file as it is on disk", async () => {
    const { screen, listed, read, row } = await fixture();

    await expect.element(row("README.md")).toBeInTheDocument();
    expect(listed.mock.calls.map(([folder]) => folder)).toEqual([""]);
    await row("src/").click();
    await row("src/app.ts").click();

    await expect
      .element(screen.getByRole("heading", { name: "app.ts" }))
      .toBeInTheDocument();
    expect(listed.mock.calls.map(([folder]) => folder)).toEqual(["", "src"]);
    await expect
      .element(screen.getByText("export const line1 = 1;"))
      .toBeInTheDocument();
    expect(read).toHaveBeenLastCalledWith("src/app.ts");
  });

  it("stops reading folders while the files tab is hidden", async () => {
    const { screen, listed, changesRead, changed, row } = await fixture([
      "files",
      "changes",
    ]);
    await row("src/").click();
    await expect.element(row("src/app.ts")).toBeInTheDocument();
    const folderReads = listed.mock.calls.length;

    await screen.getByRole("button", { name: "Open changes" }).click();
    const changeReads = changesRead.mock.calls.length;
    changed();

    await expect
      .poll(() => changesRead.mock.calls.length)
      .toBeGreaterThan(changeReads);
    expect(listed).toHaveBeenCalledTimes(folderReads);
  });

  it("reads a collapsed folder again only once it reopens, even around the open file", async () => {
    const { listed, changed, row, watchedFolders } = await fixture();
    const reads = (folder: string) =>
      listed.mock.calls.filter(([read]) => read === folder).length;
    await row("src/").click();
    await row("src/app.ts").click();
    await row("src/").click();
    await expect.element(row("src/app.ts")).not.toBeInTheDocument();
    await expect.poll(watchedFolders).toEqual([""]);
    const [rootReads, collapsedReads] = [reads(""), reads("src")];

    changed();

    await expect.poll(() => reads("")).toBeGreaterThan(rootReads);
    expect(reads("src")).toBe(collapsedReads);
    await row("src/").click();
    await expect.poll(() => reads("src")).toBe(collapsedReads + 1);
  });

  it("says which rule ignores an open file and opens that rule at its line", async () => {
    const { screen, read, row } = await fixture();

    await row("debug.log").click();
    await expect
      .element(screen.getByText("Ignored by"))
      .toHaveTextContent("Ignored by *.log in .gitignore, line 2");
    await screen
      .getByRole("button", { name: "Open .gitignore at line 2" })
      .click();

    await expect
      .element(screen.getByRole("heading", { name: ".gitignore" }))
      .toBeInTheDocument();
    expect(read).toHaveBeenLastCalledWith(".gitignore");
    await expect
      .element(screen.getByText("Ignored by"))
      .not.toBeInTheDocument();
  });

  it("drops a deleted folder with its loaded files", async () => {
    const { screen, listed, row, remove } = await fixture();
    await row("src/").click();
    await expect.element(row("src/new.ts")).toBeInTheDocument();
    const reads = listed.mock.calls.length;

    remove("src");

    await expect.element(row("src/")).not.toBeInTheDocument();
    await expect.element(row("src/app.ts")).not.toBeInTheDocument();
    await expect.element(row("src/new.ts")).not.toBeInTheDocument();
    await expect.element(row("README.md")).toBeInTheDocument();
    await expect.poll(() => listed.mock.calls.length).toBe(reads + 2);
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  });

  it("expands a folder with the keyboard and loads its children", async () => {
    const { listed, row } = await fixture();

    await expect.element(row("src/")).toBeInTheDocument();
    (row("src/").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");

    await expect.element(row("src/new.ts")).toBeInTheDocument();
    expect(listed.mock.calls.map(([folder]) => folder)).toEqual(["", "src"]);
  });

  it("opens matching files from the search field while it keeps the focus", async () => {
    const { screen, row } = await fixture();
    await row("README.md").click();
    const field = screen.getByRole("searchbox", { name: "Search files" });
    await field.fill(".ts");
    await expect.element(row("src/new.ts")).toBeVisible();

    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("heading", { name: "new.ts" }))
      .toBeVisible();
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await expect
      .element(screen.getByRole("heading", { name: "app.ts" }))
      .toBeVisible();

    await expect.element(field).toHaveFocus();
    await expect.element(row("src/new.ts")).toBeVisible();
  });

  it("opens a text match at its line and shows a changed file's diff from the menu", async () => {
    const { screen, read, row } = await fixture();

    await screen.getByRole("radio", { name: "Search text" }).click();
    await screen.getByRole("searchbox", { name: "Search text" }).fill("line90");
    await screen.getByRole("button", { name: "src/app.ts line 90" }).click();

    await expect
      .element(
        screen
          .getByRole("region", { name: "src/app.ts" })
          .getByText("export const line90 = 90;"),
      )
      .toBeInViewport();
    expect(read).toHaveBeenLastCalledWith("src/app.ts");

    await screen.getByRole("radio", { name: "Search file names" }).click();
    await screen.getByRole("searchbox", { name: "Search files" }).fill("");
    await row("src/new.ts").click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Show changes" }).click();

    await expect
      .element(screen.getByRole("article", { name: "src/new.ts" }))
      .toHaveAttribute("aria-current", "true");
  });
});

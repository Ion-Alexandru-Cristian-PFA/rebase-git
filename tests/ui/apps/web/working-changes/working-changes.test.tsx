import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import type { RepositoryFilesystemHost } from "#contracts/desktop-host/desktop-host.contract.ts";
import {
  type RepositoryRejected,
  repositoryRejected,
} from "#contracts/git/git-failures.contract.ts";
import {
  type ChangesFailure,
  type CommitChanges,
  changesFailed,
  type IgnorePaths,
  type IgnoreRule,
  ignoreTracked,
  type LeaveAmend,
  type MutateChanges,
  type RepositoryChanges,
  RepositoryChangesApi,
  type UndoDiscard,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  commitId,
  discardedChanges,
  ignoreRule,
  repositoryChanges,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { RepositoryFilesystem } from "#web/features/file-paths/path-actions.ts";
import { WorkingChanges } from "#web/features/working-changes/working-changes.tsx";

const path = "src/read-status.ts";
const before = 'export const status = "old";\n';
const after = 'export const status = "new";\n';
const patch =
  'Index: "src/read-status.ts"\n===================================================================\n--- "src/read-status.ts"\t\n+++ "src/read-status.ts"\t\n@@ -1,1 +1,1 @@\n-export const status = "old";\n+export const status = "new";\n';

const lines = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\n";
const firstHunk = "@@ -1,5 +1,5 @@\n a\n-b\n+B\n c\n d\n e\n";
const lastHunk = "@@ -8,5 +8,5 @@\n h\n i\n j\n-k\n+K\n l\n";

function hunksDiff(
  revision: string,
  before: string,
  after: string,
  ...hunks: readonly string[]
) {
  return changeDiff(path, {
    revision,
    kind: "text",
    before,
    after,
    beforeBytes: before.length,
    afterBytes: after.length,
    patch: `--- a/${path}\n+++ b/${path}\n${hunks.join("")}`,
  });
}

async function diffReady() {
  await expect
    .element(page.getByRole("button", { name: `Stage ${path}`, exact: true }))
    .toBeEnabled();
  await expect
    .element(page.getByRole("button", { name: "Next hunk" }))
    .toBeVisible();
}

async function fixture(
  extraPaths: readonly string[] = [],
  {
    staged = [],
    renamesLimited = false,
    amending = false,
    prepared = null,
    diffs: initialDiffs = {},
    afterWrite,
    rejectDiffs = false,
    repositoryId = crypto.randomUUID(),
    head = commitId,
    draftKey = JSON.stringify([crypto.randomUUID(), repositoryId, "/repo"]),
    openGitSettings = () => {},
    ignoreRules = {},
    width = 1100,
    host,
  }: {
    readonly staged?: RepositoryChanges["staged"];
    readonly renamesLimited?: boolean;
    readonly amending?: boolean;
    readonly prepared?: string | null;
    readonly diffs?: Readonly<Record<string, ChangeDiff>>;
    readonly afterWrite?: ChangeDiff;
    readonly rejectDiffs?: boolean;
    readonly repositoryId?: string;
    readonly head?: string;
    readonly draftKey?: string;
    readonly openGitSettings?: () => void;
    readonly ignoreRules?: Readonly<Record<string, IgnoreRule>>;
    readonly width?: number;
    readonly host?: RepositoryFilesystemHost;
  } = {},
) {
  let snapshot = repositoryChanges({
    head,
    message: "Old commit message",
    unstaged: [path, ...extraPaths].map((path) => changedFile(path)),
    staged,
    renamesLimited,
    amending,
    prepared,
  });
  const diff = changeDiff(path, {
    revision: "diff-one",
    kind: "text",
    before,
    after,
    beforeBytes: before.length,
    afterBytes: after.length,
    patch,
  });
  let diffs = initialDiffs;
  const mutations: MutateChanges[] = [];
  const commits: CommitChanges[] = [];
  const undos: UndoDiscard[] = [];
  const amendsLeft: LeaveAmend[] = [];
  const ignores: IgnorePaths[] = [];
  let commitFailure: ChangesFailure | RepositoryRejected | undefined;
  let rejectAmendReads = false;
  let diffsRejected = rejectDiffs;
  let staleMutations = false;
  let leftOver: readonly string[] = [path];
  let writesHeld: Promise<void> | undefined;
  let reads = 0;
  let diffReads = 0;
  const requests = fakeRequests(
    respond(RepositoryChangesApi.read, (command) => {
      reads += 1;
      if (command.amend && rejectAmendReads)
        throw rejected(
          changesFailed("Conflict", "There is no commit to amend."),
        );
      return snapshot;
    }),
    respond(RepositoryChangesApi.diff, (command) => {
      diffReads += 1;
      if (diffsRejected) throw unanswered;
      return diffs[command.path] ?? diff;
    }),
    respond(RepositoryChangesApi.mutate, async (command) => {
      mutations.push(command);
      await writesHeld;
      if (staleMutations)
        throw rejected(changesFailed("Stale", "The changes moved on."));
      const { selection } = command;
      snapshot = {
        ...snapshot,
        revision: `revision-${mutations.length}`,
        unstaged:
          command.action !== "stage"
            ? leftOver.map((path) => changedFile(path))
            : selection._tag === "Files"
              ? snapshot.unstaged.filter(
                  (file) => !selection.paths.includes(file.path),
                )
              : [],
        staged: command.action === "stage" ? [changedFile(path)] : [],
      };
      if (afterWrite) diffs = { ...diffs, [path]: afterWrite };
      return {
        changes: snapshot,
        diff:
          command.viewed !== undefined &&
          snapshot[command.viewed.section].length > 0
            ? (afterWrite ?? diff)
            : null,
        discarded:
          command.action === "discard"
            ? discardedChanges(String(mutations.length))
            : null,
      };
    }),
    respond(RepositoryChangesApi.undoDiscard, async (command) => {
      undos.push(command);
      await writesHeld;
      return { changes: snapshot, diff: null };
    }),
    respond(RepositoryChangesApi.leaveAmend, async (command) => {
      amendsLeft.push(command);
      await writesHeld;
      snapshot = { ...snapshot, amending: false };
      return { changes: snapshot, diff: null };
    }),
    respond(RepositoryChangesApi.ignore, (command) => {
      ignores.push(command);
      if (!command.untrack) throw rejected(ignoreTracked(path, 1));
      return { changes: snapshot, diff: null };
    }),
    respond(RepositoryChangesApi.ignoreRule, (input) =>
      input.includeTracked ? (ignoreRules[input.path] ?? null) : null,
    ),
    respond(RepositoryChangesApi.commit, async (command) => {
      commits.push(command);
      if (command.amend)
        snapshot = { ...snapshot, head: crypto.randomUUID(), staged: [] };
      await writesHeld;
      if (commitFailure !== undefined) throw rejected(commitFailure);
      snapshot = { ...snapshot, revision: "committed", staged: [] };
      return { changes: snapshot, diff: null };
    }),
  );
  const { queryClient, publish } = testChanges();
  const tree = (worktreePath: string) => (
    <div
      className="dark text-foreground"
      style={{ width, maxWidth: "100%", height: 700 }}
    >
      <RepositoryFilesystem value={host}>
        <WorkingChanges
          target={{
            repositoryId,
            worktreePath,
            draftKey:
              worktreePath === "/repo" ? draftKey : draftKey + worktreePath,
            active: true,
          }}
          writable
        />
      </RepositoryFilesystem>
    </div>
  );
  const view = await render(tree("/repo"), {
    environment: { requests },
    queryClient,
    notifications: { openGitSettings },
  });
  if (!rejectDiffs) await diffReady();
  return {
    view,
    switchWorktree: (worktreePath: string) => view.rerender(tree(worktreePath)),
    queryClient,
    mutations,
    commits,
    undos,
    amendsLeft,
    ignores,
    reads: () => reads,
    diffReads: () => diffReads,
    emitChange: () => {
      publish([repositoryId], "Index");
    },
    editOutside: (next: ChangeDiff) => {
      snapshot = { ...snapshot, revision: crypto.randomUUID() };
      diffs = { ...diffs, [path]: next };
    },
    switchBranch: (checkout: string) => {
      snapshot = {
        ...snapshot,
        checkout,
        revision: crypto.randomUUID(),
        amending: false,
      };
      publish([repositoryId], "Index");
    },
    advanceHead: (message: string) => {
      snapshot = {
        ...snapshot,
        head: crypto.randomUUID(),
        revision: crypto.randomUUID(),
        amending: false,
        message,
      };
    },
    rejectCommit: (failure?: ChangesFailure | RepositoryRejected) => {
      commitFailure = failure;
    },
    rejectMutationsAsStale: () => {
      staleMutations = true;
    },
    leaveOnly: (path: string) => {
      leftOver = [path];
    },
    rejectAmendReads: () => {
      rejectAmendReads = true;
    },
    acceptDiffs: () => {
      diffsRejected = false;
    },
    holdWrites: () => {
      const held = Promise.withResolvers<void>();
      writesHeld = held.promise;
      return (failure?: RepositoryRejected | ChangesFailure) => {
        writesHeld = undefined;
        if (failure) held.reject(rejected(failure));
        else held.resolve();
      };
    },
    repositoryId,
    draftKey,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem("rebase:diff-preferences:v1");
});

const discardsKey = (draftKey: string) => `rebase:discards:v1:${draftKey}`;

async function stageAll() {
  page.getByRole("button", { name: "Collapse unstaged" }).element().focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await page.getByRole("menuitem", { name: "Stage all" }).click();
}

describe("working changes", () => {
  it("shows a staged rename on one row and its source in the diff", async () => {
    const renamed = "src/ui/Button.tsx";
    const source = "src/legacy/Button.tsx";
    await fixture([], {
      staged: [
        changedFile(renamed, "R", source),
        changedFile("src/ui/Card.tsx"),
      ],
      diffs: {
        [renamed]: changeDiff(renamed, {
          revision: "renamed",
          kind: "text",
          before,
          after: before,
          beforeBytes: before.length,
          afterBytes: before.length,
        }),
      },
    });
    const row = page.getByRole("button", {
      name: `Staged ${renamed} renamed from ${source}`,
      exact: true,
    });
    await expect.element(row).toMatchTextContent("Button.tsx← legacy/");
    await expect.element(row).toHaveAccessibleDescription("Renamed");
    const next = page.getByRole("button", {
      name: "Staged src/ui/Card.tsx",
      exact: true,
    });
    expect(
      next.element().getBoundingClientRect().top -
        row.element().getBoundingClientRect().top,
    ).toBe(32);
    await row.click();
    await expect
      .element(page.getByText(`${source} → ${renamed}`))
      .toBeVisible();
    await expect.element(page.getByText("Content unchanged")).toBeVisible();
    await page.getByRole("radio", { name: "List view" }).click();
    await expect
      .element(row)
      .toMatchTextContent("Button.tsx← legacy/ · src/ui");
    await page.getByRole("radio", { name: "Tree view" }).click();
  });
  it("says when too many files changed to match renames", async () => {
    await fixture([], { renamesLimited: true });
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Renames not detected: too many changed files.");
  });
  it("collapses folders and sections independently without changing Git state", async () => {
    const f = await fixture(["src/nested/change.ts"]);
    const folder = page.getByRole("button", {
      name: "Folder src/",
      exact: true,
    });
    const nested = page.getByRole("button", {
      name: "Folder src/nested/",
      exact: true,
    });
    nested.element().focus();
    await userEvent.keyboard("{ArrowLeft}");
    folder.element().focus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(folder).toHaveAttribute("aria-expanded", "false");
    await expect.element(nested).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(nested).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(
        page.getByRole("button", { name: `Unstaged ${path}`, exact: true }),
      )
      .toBeVisible();
    await page.getByRole("button", { name: "Collapse unstaged" }).click();
    await expect.element(folder).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Expand unstaged" }).click();
    await expect.element(folder).toBeVisible();
    await expect.element(nested).toHaveAttribute("aria-expanded", "false");
    await nested.dblClick();
    await expect.element(nested).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Collapse staged" }).click();
    await page.getByRole("button", { name: "Expand staged" }).click();
    await expect
      .element(page.getByRole("button", { name: "Collapse staged" }))
      .toHaveAttribute("aria-expanded", "true");
    expect(f.mutations).toEqual([]);
  });
  it("selects a folder instead of its files and shows every file under it", async () => {
    const nestedPath = "src/nested/change.ts";
    const f = await fixture([nestedPath, "README.md"]);
    const folder = page.getByRole("button", {
      name: "Folder src/",
      exact: true,
    });

    await folder.click();

    await expect.element(folder).toHaveAttribute("aria-current", "true");
    await expect
      .element(
        page.getByRole("button", { name: `Unstaged ${path}`, exact: true }),
      )
      .toHaveAttribute("aria-pressed", "false");
    const diff = page.getByRole("region", { name: "Diff of src/" });
    await expect
      .element(diff.getByRole("article", { name: path }))
      .toBeVisible();
    await expect
      .element(diff.getByRole("article", { name: nestedPath }))
      .toBeVisible();
    await expect
      .element(diff.getByRole("article", { name: "README.md" }))
      .not.toBeInTheDocument();
    await folder.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Stage\b/ }).click();
    await expect.poll(() => f.mutations.length).toBe(1);
    expect(f.mutations[0]?.selection).toEqual({
      _tag: "Files",
      paths: [nestedPath, path],
    });
  });
  it("shows only the files matching the filter in a folder diff", async () => {
    const nestedPath = "src/nested/change.ts";
    await fixture([nestedPath]);
    await page
      .getByRole("button", { name: "Folder src/", exact: true })
      .click();
    const diff = page.getByRole("region", { name: "Diff of src/" });
    await expect
      .element(diff.getByRole("article", { name: path }))
      .toBeVisible();

    await page
      .getByRole("textbox", { name: "Filter changed files" })
      .fill("nested");

    await expect
      .element(diff.getByRole("article", { name: path }))
      .not.toBeInTheDocument();
    await expect
      .element(diff.getByRole("article", { name: nestedPath }))
      .toBeVisible();
  });
  it("loads folder diffs near the viewport and empties scrolled-past ones", async () => {
    const paths = Array.from(
      { length: 40 },
      (_, index) => `src/z-${String(index).padStart(2, "0")}.ts`,
    );
    const f = await fixture(paths);
    await page
      .getByRole("button", { name: "Folder src/", exact: true })
      .click();
    const diff = page.getByRole("region", { name: "Diff of src/" });
    const lines = (name: string) =>
      diff
        .getByRole("article", { name, exact: true })
        .element()
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelectorAll("[data-line]").length ?? 0;
    await expect.poll(() => lines(path)).toBeGreaterThan(0);
    expect(f.diffReads()).toBeLessThan(paths.length);

    const scroller = diff
      .element()
      .querySelector<HTMLElement>(".overflow-auto");
    scroller?.scrollTo({ top: scroller.scrollHeight });
    await expect.poll(() => lines("src/z-39.ts")).toBeGreaterThan(0);
    await expect.poll(() => lines(path)).toBe(0);
  });
  it("keeps a file's menu open while the list scrolls it out of view", async () => {
    const paths = Array.from(
      { length: 200 },
      (_, index) => `src/z-${String(index).padStart(3, "0")}.ts`,
    );
    await fixture(paths);
    const files = page.getByRole("region", { name: "Unstaged files" });
    const scroller = files
      .element()
      .querySelector<HTMLElement>(".overflow-auto");
    await files
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click({ button: "right" });
    const discard = page.getByRole("menuitem", { name: "Discard 1 file" });
    await expect.element(discard).toBeVisible();

    scroller?.scrollTo({ top: scroller.scrollHeight });
    await expect
      .poll(() =>
        scroller?.querySelector('[aria-label="Unstaged src/z-199.ts"]'),
      )
      .not.toBeNull();

    await expect.element(discard).toBeVisible();
  });

  it("walks the files with the arrow keys as one tab stop and stages with Space", async () => {
    const nestedPath = "src/nested/change.ts";
    const f = await fixture([nestedPath, "src/z.ts"]);
    const files = page.getByRole("region", { name: "Unstaged files" });
    const row = (file: string) =>
      files.getByRole("button", { name: `Unstaged ${file}`, exact: true });
    await row(path).click();

    await userEvent.keyboard("{ArrowUp}");
    await expect.element(row(nestedPath)).toHaveFocus();
    await expect
      .element(row(nestedPath))
      .toHaveAttribute("aria-current", "true");
    await userEvent.keyboard("{ArrowDown}{Tab}");
    expect(files.element().contains(document.activeElement)).toBe(false);
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(row(path)).toHaveFocus();
    await userEvent.keyboard("{ArrowUp} ");

    await expect
      .poll(() => f.mutations)
      .toMatchObject([
        { action: "stage", selection: { _tag: "Files", paths: [nestedPath] } },
      ]);
    await expect.element(row(path)).toHaveFocus();
    await expect.element(row(path)).toHaveAttribute("aria-current", "true");
  });
  it("selects every shown file with Control+A and discards them with Delete", async () => {
    const f = await fixture(["src/other.ts", "README.md"]);
    const row = (file: string) =>
      page.getByRole("button", { name: `Unstaged ${file}`, exact: true });
    await page
      .getByRole("textbox", { name: "Filter changed files" })
      .fill("src/");
    await row(path).click();

    await userEvent.keyboard("{Control>}a{/Control}");
    await expect.element(page.getByText("2 selected")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText("2 selected")).not.toBeInTheDocument();
    await expect.element(row("README.md")).not.toBeInTheDocument();
    await userEvent.keyboard("{Control>}a{/Control}{Delete}");

    await expect
      .poll(() => f.mutations)
      .toMatchObject([
        {
          action: "discard",
          selection: { _tag: "Files", paths: ["src/other.ts", path] },
        },
      ]);
  });
  it("clears the filter with Escape or its button", async () => {
    await fixture();
    const filter = page.getByRole("textbox", { name: "Filter changed files" });
    await filter.fill("read");
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click();

    await userEvent.keyboard("{Escape}");

    await expect.element(filter).toHaveValue("");
    await filter.fill("read");
    await page.getByRole("button", { name: "Clear filter" }).click();
    await expect.element(filter).toHaveValue("");
    await expect.element(filter).toHaveFocus();
  });
  it("stages only the double-clicked file", async () => {
    const f = await fixture(["src/other.ts"]);
    const row = page.getByRole("button", {
      name: `Unstaged ${path}`,
      exact: true,
    });
    await row.click();
    await userEvent.keyboard("{Control>}a{/Control}");

    await row.dblClick();

    await expect
      .poll(() => f.mutations)
      .toMatchObject([
        { action: "stage", selection: { _tag: "Files", paths: [path] } },
      ]);
  });
  it("stages the shown files of a folder with the button on its row", async () => {
    const f = await fixture(["src/nested/change.ts", "README.md"]);
    await page
      .getByRole("textbox", { name: "Filter changed files" })
      .fill("status");
    await page
      .getByRole("button", { name: "Folder src/", exact: true })
      .hover();

    await page.getByRole("button", { name: "Stage folder src/" }).click();

    await expect
      .poll(() => f.mutations)
      .toMatchObject([
        { action: "stage", selection: { _tag: "Files", paths: [path] } },
      ]);
  });
  it("discards the whole section from its header menu", async () => {
    const f = await fixture(["src/other.ts"]);

    await page
      .getByRole("button", { name: "Collapse unstaged" })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Discard all" }).click();

    await expect
      .poll(() => f.mutations)
      .toMatchObject([
        { action: "discard", section: "unstaged", selection: { _tag: "All" } },
      ]);
  });
  it("copies a file's path and shows the file in its folder", async () => {
    const host = {
      revealRepository: vi
        .fn<RepositoryFilesystemHost["revealRepository"]>()
        .mockResolvedValue(undefined),
    };
    const written = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    await fixture([], { host });
    const row = page.getByRole("button", {
      name: `Unstaged ${path}`,
      exact: true,
    });

    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy" }).click();
    await page.getByRole("menuitem", { name: "Path", exact: true }).click();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show in folder" }).click();

    expect(written).toHaveBeenCalledWith(path);
    expect(host.revealRepository).toHaveBeenCalledWith(`/repo/${path}`);
  });
  it.each([
    { choice: "All .ts files", request: { paths: [path], extension: ".ts" } },
    { choice: "This folder", request: { paths: ["src/"] } },
  ])("ignores $choice from the menu of a file", async ({ choice, request }) => {
    const f = await fixture();

    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Ignore" }).click();
    await page.getByRole("menuitem", { name: ".gitignore" }).click();
    await page.getByRole("menuitem", { name: choice }).click();
    await expect
      .element(
        page.getByText(
          `${path} stays on your disk, but the next commit leaves it out of the repository.`,
        ),
      )
      .toBeVisible();
    await page.getByRole("button", { name: "Ignore and untrack" }).click();

    await expect
      .poll(() => f.ignores)
      .toMatchObject([
        { target: "repository", untrack: false, ...request },
        { target: "repository", untrack: true, ...request },
      ]);
  });
  it("ignores a folder and untracks its tracked files only after confirmation", async () => {
    const f = await fixture(["src/nested/change.ts"]);

    await page
      .getByRole("button", { name: "Folder src/", exact: true })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Ignore" }).click();
    await page.getByRole("menuitem", { name: ".gitignore" }).click();
    const confirmation = page.getByRole("alertdialog", {
      name: "Ignore and untrack read-status.ts?",
    });
    await confirmation
      .getByRole("button", { name: "Ignore and untrack" })
      .click();

    await expect.poll(() => f.ignores.length).toBe(2);
    expect(f.ignores).toMatchObject([
      { target: "repository", paths: ["src/"], untrack: false },
      { target: "repository", paths: ["src/"], untrack: true },
    ]);
    await expect.element(confirmation).not.toBeInTheDocument();
  });
  it("says which rule matches a tracked file and untracks it after confirmation", async () => {
    const f = await fixture([], {
      ignoreRules: { [path]: ignoreRule("src/", 4) },
    });

    await expect
      .element(page.getByText("Matches"))
      .toHaveTextContent(
        "Matches src/ in .gitignore, line 4, but Git still tracks it",
      );
    await page.getByRole("button", { name: "Untrack", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", {
      name: "Untrack read-status.ts?",
    });
    await confirmation.getByRole("button", { name: "Untrack" }).click();

    await expect.poll(() => f.ignores.length).toBe(1);
    expect(f.ignores[0]).toMatchObject({
      target: null,
      paths: [path],
      untrack: true,
    });
    await expect.element(confirmation).not.toBeInTheDocument();
  });
  it.each(["Control", "Meta"] as const)(
    "selects multiple file rows with %s and stages the selection",
    async (modifier) => {
      const otherPath = "src/write-status.ts";
      const f = await fixture([otherPath]);
      await page
        .getByRole("button", { name: `Unstaged ${path}`, exact: true })
        .click();
      await page
        .getByRole("button", { name: `Unstaged ${otherPath}`, exact: true })
        .click({ modifiers: [modifier] });
      await expect
        .element(page.getByText("2 selected", { exact: true }))
        .toBeVisible();
      await page.getByRole("button", { name: "Stage", exact: true }).click();
      await expect.poll(() => f.mutations.length).toBe(1);
      expect(f.mutations[0]?.selection).toEqual({
        _tag: "Files",
        paths: [path, otherPath],
      });
    },
  );
  it("highlights only selected files, not the open one", async () => {
    const others = ["src/write-status.ts", "src/x.ts"];
    await fixture([...others, "src/y.ts"]);
    const row = (path: string) =>
      page.getByRole("button", { name: `Unstaged ${path}`, exact: true });
    const background = (path: string) =>
      getComputedStyle(row(path).element().parentElement ?? document.body)
        .backgroundColor;
    await row(path).click();
    for (const other of [...others, path])
      await row(other).click({ modifiers: ["Control"] });

    await expect.element(page.getByText("2 selected")).toBeVisible();
    await expect.element(row(path)).toHaveAttribute("aria-current", "true");
    await page.getByRole("textbox", { name: "Commit subject" }).hover();
    await expect.poll(() => background(path)).toBe(background("src/y.ts"));
    expect(background("src/x.ts")).not.toBe(background(path));
  });
  it("says which side of a partly staged file is open and selects only that side", async () => {
    const other = "src/write-status.ts";
    await fixture([other], { staged: [changedFile(path)] });
    const row = (side: string, file = path) =>
      page.getByRole("button", { name: `${side} ${file}`, exact: true });
    const diff = page.getByRole("region", { name: "File diff" });

    await row("Unstaged").click();
    await expect
      .element(diff.getByText("Unstaged", { exact: true }))
      .toBeVisible();
    await row("Staged").click();

    await expect
      .element(diff.getByText("Staged", { exact: true }))
      .toBeVisible();
    await expect.element(row("Staged")).toHaveAttribute("aria-current", "true");
    await expect.element(row("Staged")).toHaveAttribute("aria-pressed", "true");
    await expect.element(row("Unstaged")).not.toHaveAttribute("aria-current");
    await expect
      .element(row("Unstaged"))
      .toHaveAttribute("aria-pressed", "false");

    await row("Unstaged", other).click({ modifiers: ["Shift"] });

    await expect
      .element(row("Unstaged", other))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(row("Unstaged"))
      .toHaveAttribute("aria-pressed", "false");
  });
  it("opens a file when its menu opens, as a folder does", async () => {
    const other = "src/write-status.ts";
    await fixture([other]);
    const row = page.getByRole("button", {
      name: `Unstaged ${other}`,
      exact: true,
    });

    await row.click({ button: "right" });
    await userEvent.keyboard("{Escape}");

    await expect.element(row).toHaveAttribute("aria-current", "true");
    await expect.element(row).toHaveAttribute("aria-pressed", "true");
  });
  it("stages the whole selection from a selected row and one file from another", async () => {
    const [second, third] = ["src/second.ts", "src/third.ts"];
    const f = await fixture([second, third]);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button(`Unstaged ${path}`).click();
    await button(`Unstaged ${second}`).click({ modifiers: ["Control"] });

    await expect.element(button(`Stage ${third}`)).toBeEnabled();
    await button(`Unstaged ${second}`).hover();
    await button("Stage 2 selected files").last().click();

    await expect
      .poll(() => f.mutations[0]?.selection)
      .toEqual({ _tag: "Files", paths: [path, second] });
  });
  it("discards only selected files matching the filter", async () => {
    const f = await fixture(["src/write-status.ts"]);
    const row = page.getByRole("button", {
      name: `Unstaged ${path}`,
      exact: true,
    });
    await row.click();
    await page
      .getByRole("button", {
        name: "Unstaged src/write-status.ts",
        exact: true,
      })
      .click({ modifiers: ["Control"] });
    await page
      .getByRole("textbox", { name: "Filter changed files" })
      .fill("READ");

    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Discard 1 file" }).click();

    await expect
      .poll(() => f.mutations[0]?.selection)
      .toEqual({
        _tag: "Files",
        paths: [path],
      });
  });
  it("restores the normal draft and reloads the amend message when HEAD changes", async () => {
    const f = await fixture();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const amend = page.getByRole("checkbox", { name: "Amend last commit" });
    await subject.fill("New commit draft");
    await amend.click();
    await expect.element(subject).toHaveValue("Old commit message");
    await subject.fill("Edited amend draft");
    await amend.click();
    await expect.element(subject).toHaveValue("New commit draft");
    f.advanceHead("Another commit");
    await amend.click();
    await expect.element(subject).toHaveValue("Another commit");
    f.advanceHead("External commit");
    f.emitChange();
    await expect.element(amend).not.toBeChecked();
    await expect.element(subject).toHaveValue("New commit draft");
    await expect
      .element(page.getByText("Amend stopped because HEAD changed"))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Copy draft" }))
      .not.toBeInTheDocument();
  });
  it("keeps the interrupted amend draft available to copy without changing either commit message", async () => {
    const f = await fixture();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const subject = page.getByLabelText("Commit subject");
    const description = page.getByLabelText("Commit description");
    const amend = page.getByRole("checkbox", { name: "Amend last commit" });
    await subject.fill("Next commit");
    await description.fill("Work in progress");
    await amend.click();
    await expect.element(subject).toHaveValue("Old commit message");
    await subject.fill("Limit retry attempts");
    await description.fill("Stop after three failures.");

    f.advanceHead("External commit");
    f.emitChange();

    await expect.element(amend).not.toBeChecked();
    await expect.element(subject).toHaveValue("Next commit");
    await expect.element(description).toHaveValue("Work in progress");
    await expect.element(description).toHaveFocus();
    await expect
      .element(page.getByText("Amend stopped because HEAD changed"))
      .toBeVisible();
    await expect.element(page.getByText(commitId.slice(0, 8))).toBeVisible();
    await amend.click();
    await expect.element(subject).toHaveValue("External commit");
    await page.getByRole("button", { name: "Copy draft" }).click();
    expect(copy).toHaveBeenCalledWith(
      "Limit retry attempts\n\nStop after three failures.",
    );
    await expect.element(subject).toHaveValue("External commit");
    await expect.element(description).toHaveValue("");
    await page.getByRole("button", { name: "Dismiss notification" }).click();
    await expect
      .element(page.getByText("Amend stopped because HEAD changed"))
      .not.toBeInTheDocument();
    await amend.click();
    await expect.element(subject).toHaveValue("Next commit");
    await expect.element(description).toHaveValue("Work in progress");
  });
  it("keeps the draft available until dismissed when HEAD moves with Changes closed", async () => {
    const f = await fixture();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const subject = page.getByLabelText("Commit subject");
    const notice = page.getByRole("button", { name: "Copy draft" });
    await page.getByRole("checkbox", { name: "Amend last commit" }).click();
    await expect.element(subject).toHaveValue("Old commit message");
    await subject.fill("Keep this draft");
    await f.view.unmount();

    const target = {
      repositoryId: f.repositoryId,
      draftKey: f.draftKey,
      head: crypto.randomUUID(),
    };
    const reopened = await fixture([], target);
    await expect.element(notice).toBeVisible();
    await reopened.view.unmount();
    const again = await fixture([], target);
    await notice.click();
    expect(copy).toHaveBeenCalledWith("Keep this draft");
    await page.getByRole("button", { name: "Dismiss notification" }).click();
    await again.view.unmount();
    await fixture([], target);
    await expect.element(notice).not.toBeInTheDocument();
  });
  it("does not report a later HEAD change after reopening Changes on the same commit", async () => {
    const f = await fixture();
    const subject = page.getByLabelText("Commit subject");
    const amend = page.getByRole("checkbox", { name: "Amend last commit" });
    await amend.click();
    await expect.element(subject).toHaveValue("Old commit message");
    await subject.fill("Paused amend");
    await f.view.unmount();

    const reopened = await fixture([], {
      repositoryId: f.repositoryId,
      draftKey: f.draftKey,
    });
    await expect.element(amend).not.toBeChecked();
    reopened.advanceHead("Later commit");
    reopened.emitChange();
    await amend.click();
    await expect.element(subject).toHaveValue("Later commit");
    await expect
      .element(page.getByRole("button", { name: "Copy draft" }))
      .not.toBeInTheDocument();
  });
  it("re-reads changes when the server reports this repository changed or the window regains focus", async () => {
    const f = await fixture();
    const beforeChange = f.reads();
    f.emitChange();
    await expect.poll(f.reads).toBeGreaterThan(beforeChange);
    const beforeFocus = f.reads();
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(f.reads).toBeGreaterThan(beforeFocus);
  });
  it("places the composer beneath the right tree and renders Shiki with working display controls", async () => {
    await fixture();
    const tree = page
      .getByRole("region", { name: "Changed files", exact: true })
      .element()
      .getBoundingClientRect();
    const editor = page
      .getByRole("region", { name: "Commit editor" })
      .element()
      .getBoundingClientRect();
    const diff = page
      .getByRole("region", { name: "File diff", exact: true })
      .element()
      .getBoundingClientRect();
    expect(tree.left).toBeGreaterThan(diff.left);
    expect(tree.width).toBeLessThan(diff.width);
    expect(
      page
        .getByRole("region", { name: "Staged files", exact: true })
        .element()
        .getBoundingClientRect().height,
    ).toBeLessThan(100);
    expect(editor.top).toBeGreaterThanOrEqual(tree.bottom);
    expect(editor.left).toBeCloseTo(tree.left, 0);
    await expect
      .poll(
        () =>
          document
            .querySelector("diffs-container")
            ?.shadowRoot?.querySelectorAll("[data-line]").length ?? 0,
      )
      .toBeGreaterThan(0);
    expect(
      document
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelectorAll("[data-diffs-header]").length,
    ).toBe(1);
    expect(
      document
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector("[data-prev-name]"),
    ).toBeNull();
    await expect
      .poll(() => {
        const tokens = document
          .querySelector("diffs-container")
          ?.shadowRoot?.querySelectorAll("[data-line] span");
        return new Set(
          Array.from(tokens ?? [], (token) => getComputedStyle(token).color),
        ).size;
      })
      .toBeGreaterThan(1);
    await page.getByRole("radio", { name: "Split" }).click();
    await expect
      .element(page.getByRole("radio", { name: "Split" }))
      .toBeChecked();
    await expect
      .poll(() => {
        const root = document.querySelector("diffs-container")?.shadowRoot;
        const pre = root?.querySelector('[data-diff-type="split"]');
        const lines = Array.from(root?.querySelectorAll("[data-line]") ?? []);
        return (
          pre !== null &&
          lines.some(
            (line) =>
              line.textContent?.includes('"old"') &&
              line.getBoundingClientRect().height > 0,
          ) &&
          lines.some(
            (line) =>
              line.textContent?.includes('"new"') &&
              line.getBoundingClientRect().height > 0,
          )
        );
      })
      .toBe(true);
  });
  it("shows a unified diff while the pane is too narrow for the chosen split", async () => {
    localStorage.setItem(
      "rebase:diff-preferences:v1",
      JSON.stringify({ split: true, wrap: false, tree: true }),
    );
    await fixture([], { width: 700 });

    await expect
      .poll(() =>
        document
          .querySelector("diffs-container")
          ?.shadowRoot?.querySelector("[data-diff-type]")
          ?.getAttribute("data-diff-type"),
      )
      .toBe("single");
    await expect
      .element(page.getByRole("radiogroup", { name: "Diff layout" }))
      .not.toBeInTheDocument();
  });
  it("follows the last file across staging and unstaging its hunk", async () => {
    const f = await fixture([], {
      afterWrite: changeDiff(path, {
        kind: "text",
        revision: "diff-two",
        before,
        after,
        patch,
      }),
    });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button(`Stage ${path}`).click();
    await expect
      .element(button(`Staged ${path}`))
      .toHaveAttribute("aria-current", "true");
    await button("Next hunk").click();
    await button("Unstage hunk").click();
    await expect
      .element(button(`Unstaged ${path}`))
      .toHaveAttribute("aria-current", "true");
    await diffReady();
    expect(f.mutations[1]).toMatchObject({
      action: "unstage",
      section: "staged",
      revision: "revision-1",
      viewed: { section: "staged", path },
      selection: { _tag: "Lines", path, revision: "diff-two" },
    });
  });
  it("steps through hunks, discards the selected hunk and selects the next one in the same view after the write", async () => {
    const oneHunk = lines.replace("b\n", "B\n");
    const f = await fixture([], {
      diffs: {
        [path]: hunksDiff(
          "two-hunks",
          lines,
          oneHunk.replace("k\n", "K\n"),
          firstHunk,
          lastHunk,
        ),
      },
      afterWrite: hunksDiff("one-hunk", lines, oneHunk, firstHunk),
    });
    const next = page.getByRole("button", { name: "Next hunk" });
    await expect
      .element(page.getByText("2 hunks", { exact: true }))
      .toBeVisible();
    await next.click();
    await expect.element(page.getByText("1/2", { exact: true })).toBeVisible();
    await expect
      .element(page.getByText("2 lines selected", { exact: true }))
      .toBeVisible();
    await next.click();
    await expect.element(page.getByText("2/2", { exact: true })).toBeVisible();
    await expect.element(next).toBeDisabled();
    const shown = document.querySelector("diffs-container");
    await page
      .getByRole("button", { name: "Discard hunk", exact: true })
      .click();
    await expect.poll(() => f.mutations.length).toBe(1);
    expect(f.mutations[0]).toMatchObject({
      action: "discard",
      section: "unstaged",
      selection: {
        _tag: "Lines",
        path,
        revision: "two-hunks",
        lines: ["-11", "+11"],
      },
    });
    await expect.element(page.getByText("1/1", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Stage hunk", exact: true }))
      .toBeEnabled();
    expect(shown?.isConnected).toBe(true);
  });
  it("keeps the code in place when a selection shows its actions", async () => {
    await fixture();
    const top = () =>
      document
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector("[data-line]")
        ?.getBoundingClientRect().top;
    await expect.poll(top).toBeGreaterThan(0);
    const before = top();

    await page.getByRole("button", { name: "Next hunk" }).click();

    await expect
      .element(page.getByRole("button", { name: "Discard hunk", exact: true }))
      .toBeVisible();
    expect(top()).toBe(before);
  });
  it("deselects a hunk when an outside edit changes the file", async () => {
    const chosen = lines.replace("k\n", "K\n");
    const f = await fixture([], {
      diffs: { [path]: hunksDiff("chosen", lines, chosen, lastHunk) },
    });
    await page.getByRole("button", { name: "Next hunk" }).click();
    await expect.element(page.getByText("1/1", { exact: true })).toBeVisible();

    f.editOutside(
      hunksDiff(
        "both",
        lines,
        chosen.replace("b\n", "B\n"),
        firstHunk,
        lastHunk,
      ),
    );
    f.emitChange();

    await expect
      .element(page.getByText("2 hunks", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Discard hunk" }))
      .not.toBeInTheDocument();
  });
  it("deselects a hunk that is gone after its write was rejected", async () => {
    const both = lines.replace("b\n", "B\n").replace("k\n", "K\n");
    const f = await fixture([], {
      diffs: { [path]: hunksDiff("both", lines, both, firstHunk, lastHunk) },
    });
    await page.getByRole("button", { name: "Next hunk" }).click();
    f.rejectMutationsAsStale();
    const stage = page.getByRole("button", { name: "Stage hunk", exact: true });
    await stage.click();
    await expect.element(page.getByText("The changes moved on.")).toBeVisible();
    await expect.element(stage).toBeEnabled();

    f.editOutside(
      hunksDiff("last", lines, lines.replace("k\n", "K\n"), lastHunk),
    );
    f.emitChange();

    await expect
      .element(page.getByText("1 hunk", { exact: true }))
      .toBeVisible();
  });
  it("clears a selected file once it leaves the list", async () => {
    const other = "src/write-status.ts";
    const f = await fixture([other]);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button(`Unstaged ${path}`).click();
    await button(`Unstaged ${other}`).click({ modifiers: ["Control"] });
    await expect.element(page.getByText("2 selected")).toBeVisible();

    await button("Stage").click();
    await expect.element(button(`Unstage ${path}`)).toBeInTheDocument();
    await button(`Unstage ${path}`).click();

    await expect.element(button(`Stage ${path}`)).toBeInTheDocument();
    await expect
      .element(button(`Unstaged ${path}`))
      .toHaveAttribute("aria-pressed", "false");
    expect(f.mutations).toHaveLength(2);
  });
  it("discards without asking and undoes one discard per Ctrl+Z outside text fields", async () => {
    const f = await fixture();
    const discard = page.getByRole("button", {
      name: `Discard unstaged ${path}`,
      exact: true,
    });
    await discard.click();
    await expect.poll(() => f.mutations.length).toBe(1);
    await discard.click();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Discarded read-status.ts");

    await page.getByRole("textbox", { name: "Commit subject" }).click();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(page.getByRole("status").query()).not.toBeNull();
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect
      .poll(() => f.undos.map(({ discarded }) => discarded))
      .toEqual([discardedChanges("2")]);
    await expect.element(page.getByRole("status")).toBeVisible();
    await userEvent.keyboard("{Control>}z{/Control}");

    await expect
      .poll(() => f.undos.map(({ discarded }) => discarded))
      .toEqual([discardedChanges("2"), discardedChanges("1")]);
    await expect.element(page.getByRole("status")).not.toBeInTheDocument();
  });
  it("names the discard that is undone next and offers it only on its own branch", async () => {
    const f = await fixture(["report.ts"]);
    const notice = page.getByRole("status");
    const discard = (name: string) =>
      page
        .getByRole("button", { name: `Discard unstaged ${name}`, exact: true })
        .click();
    await discard("report.ts");
    await expect.element(notice).toHaveTextContent("Discarded report.ts");
    await discard(path);
    await expect.element(notice).toHaveTextContent("Discarded read-status.ts");

    f.switchBranch("refs/heads/topic");
    await expect.element(notice).not.toBeInTheDocument();
    await userEvent.keyboard("{Control>}z{/Control}");
    f.switchBranch("refs/heads/main");
    await expect.element(notice).toBeVisible();
    expect(f.undos).toEqual([]);

    await page.getByRole("button", { name: "Undo discard" }).click();
    await expect.element(notice).toHaveTextContent("Discarded report.ts");
  });

  it("offers to undo a discard next to the diff when the file list is hidden", async () => {
    const f = await fixture();
    f.view.container.style.width = "500px";
    await page.getByRole("button", { name: "Next hunk" }).click();
    await page
      .getByRole("button", { name: "Discard hunk", exact: true })
      .click();

    await page.getByRole("button", { name: "Undo discard" }).click();

    await expect.poll(() => f.undos.length).toBe(1);
  });
  it("retries a failed discard undo before the queued undo", async () => {
    const f = await fixture();
    const discard = page.getByRole("button", {
      name: `Discard unstaged ${path}`,
      exact: true,
    });
    await discard.click();
    await discard.click();
    const undo = page.getByRole("button", { name: "Undo discard" });
    const release = f.holdWrites();
    await undo.click();
    await expect.poll(() => f.undos.length).toBe(1);
    await undo.click();
    await expect.element(undo).not.toBeInTheDocument();
    release(repositoryRejected("Busy", "The Git index is locked."));
    await expect
      .element(page.getByText("Another Git operation is running."))
      .toBeVisible();

    await undo.click();
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect
      .poll(() => f.undos.map(({ discarded }) => discarded))
      .toEqual([
        discardedChanges("2"),
        discardedChanges("2"),
        discardedChanges("1"),
      ]);
    await expect.element(undo).not.toBeInTheDocument();
  });
  it.each(["Conflict", "Unsupported"] as const)(
    "reaches an older discard when the newest one can no longer be undone: %s",
    async (reason) => {
      const f = await fixture();
      const discard = page.getByRole("button", {
        name: `Discard unstaged ${path}`,
        exact: true,
      });
      await discard.click();
      await expect.poll(() => f.mutations.length).toBe(1);
      await discard.click();
      const undo = page.getByRole("button", { name: "Undo discard" });
      await expect.poll(() => f.mutations.length).toBe(2);
      const release = f.holdWrites();
      await undo.click();
      await expect.poll(() => f.undos.length).toBe(1);
      release(changesFailed(reason, "These files changed."));
      const problem = page.getByText("These files changed.");
      await expect.element(problem).toBeVisible();
      await expect
        .poll(() => {
          const { bottom } = problem.element().getBoundingClientRect();
          return bottom < undo.element().getBoundingClientRect().top;
        })
        .toBe(true);

      await undo.click();
      await undo.click();
      await expect
        .poll(() => f.undos.map(({ discarded }) => discarded))
        .toEqual([
          discardedChanges("2"),
          discardedChanges("1"),
          discardedChanges("2"),
        ]);
    },
  );
  it("undoes a discard once, and again only if the page was loaded before it finished", async () => {
    const f = await fixture();
    await page
      .getByRole("button", { name: `Discard unstaged ${path}`, exact: true })
      .click();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Discarded read-status.ts");
    const undo = page.getByRole("button", { name: "Undo discard" });
    const release = f.holdWrites();
    await undo.click();
    await expect.poll(() => f.undos.length).toBe(1);
    await expect.element(undo).not.toBeInTheDocument();
    const loadAgain = () => {
      const draftKey = crypto.randomUUID();
      localStorage.setItem(
        discardsKey(draftKey),
        localStorage.getItem(discardsKey(f.draftKey)) ?? "",
      );
      return fixture([], { draftKey });
    };
    await f.view.unmount();

    const loaded = await loadAgain();
    await undo.click();
    await expect
      .poll(() => loaded.undos.map(({ discarded }) => discarded))
      .toEqual([discardedChanges("1")]);
    await loaded.view.unmount();
    release();
    await expect
      .poll(() => localStorage.getItem(discardsKey(f.draftKey)))
      .toBe("[]");
    await loadAgain();
    await expect.element(undo).not.toBeInTheDocument();
  });
  it("offers a stored discard again after a restart for a week", async () => {
    const day = 24 * 60 * 60 * 1_000;
    const undo = page.getByRole("button", { name: "Undo discard" });
    const openWithDiscard = (days: number) => {
      const draftKey = crypto.randomUUID();
      localStorage.setItem(
        discardsKey(draftKey),
        JSON.stringify([
          {
            discarded: discardedChanges("1"),
            paths: [path],
            lines: false,
            at: Date.now() - days * day,
          },
        ]),
      );
      return fixture([], { draftKey });
    };

    const recent = await openWithDiscard(6);
    await expect.element(undo).toBeVisible();
    await recent.view.unmount();

    await openWithDiscard(8);
    await expect.element(undo).not.toBeInTheDocument();
  });
  it("undoes a discard in its own worktree while another one is being restored", async () => {
    const f = await fixture();
    const discard = page.getByRole("button", {
      name: `Discard unstaged ${path}`,
      exact: true,
    });
    const undo = page.getByRole("button", { name: "Undo discard" });
    await discard.click();
    await expect.element(undo).toBeVisible();
    await f.switchWorktree("/repo/topic");
    await expect.element(undo).not.toBeInTheDocument();
    await discard.click();
    await expect.element(undo).toBeVisible();

    const release = f.holdWrites();
    await undo.click();
    await f.switchWorktree("/repo");
    await undo.click();
    await expect
      .poll(() => f.undos.map(({ worktreePath }) => worktreePath))
      .toEqual(["/repo/topic", "/repo"]);
    await f.switchWorktree("/repo/topic");
    await expect.element(undo).not.toBeInTheDocument();
    release();
  });
  it("keeps discard undo through staging, unstaging and committing another file", async () => {
    const f = await fixture(["report.ts"]);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("Discard unstaged report.ts").click();
    await button(`Stage ${path}`).click();
    await button(`Unstage ${path}`).click();
    await button(`Stage ${path}`).click();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await subject.fill("Update status");
    await button("Commit 1 staged file").click();
    await expect.element(subject).toHaveValue("");
    await expect
      .element(page.getByText("No changes", { exact: true }))
      .toBeVisible();

    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{Control>}z{/Control}");
    await page.getByRole("button", { name: "Undo discard" }).click();
    await expect
      .poll(() => f.undos.map(({ discarded }) => discarded))
      .toEqual([discardedChanges("1")]);
  });
  it("forgets every discard of the branch once the notice is dismissed", async () => {
    const f = await fixture(["report.ts"]);
    for (const name of ["report.ts", path])
      await page
        .getByRole("button", { name: `Discard unstaged ${name}`, exact: true })
        .click();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Discarded read-status.ts");

    await page.getByRole("button", { name: "Dismiss discard" }).click();

    await expect.element(page.getByRole("status")).not.toBeInTheDocument();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(f.undos).toEqual([]);
  });
  it("discards no second file when a double click lands on the row that moved up", async () => {
    const f = await fixture(["src/second.ts", "src/third.ts"]);
    const discard = (name: string) =>
      page.getByRole("button", {
        name: `Discard unstaged ${name}`,
        exact: true,
      });
    await page.getByRole("button", { name: `Stage src/second.ts` }).click();
    await expect.element(discard("src/third.ts")).toBeEnabled();

    discard("src/third.ts")
      .element()
      .dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    await discard("src/third.ts").click();

    await expect
      .poll(() => f.mutations.map(({ action }) => action))
      .toEqual(["stage", "discard"]);
  });
  it("fills an empty draft with the message Git prepared for a squash", async () => {
    const f = await fixture([], {
      prepared: "Squashed commit of the following:\n\ncommit one",
    });
    const subject = page.getByLabelText("Commit subject");
    await expect
      .element(subject)
      .toHaveValue("Squashed commit of the following:");
    await expect
      .element(page.getByLabelText("Commit description"))
      .toHaveValue("commit one");

    await subject.fill("Add search");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect
      .poll(() => f.commits[0]?.message)
      .toBe("Add search\n\ncommit one");
  });

  it("commits every change when nothing is staged", async () => {
    const f = await fixture(["src/other.ts"]);
    await page
      .getByRole("textbox", { name: "Commit subject" })
      .fill("Everything");
    await page
      .getByRole("button", { name: "Commit all 2 files", exact: true })
      .click();
    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toHaveValue("");
    expect(f.commits).toHaveLength(1);
  });
  it("stages everything first when the last staged file was unstaged or a filter hides files", async () => {
    const f = await fixture(["src/other.ts"], {
      staged: [changedFile("src/ready.ts")],
    });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const filter = page.getByRole("textbox", { name: "Filter changed files" });
    await subject.fill("Only this file");
    await expect.element(button("Commit 1 staged file")).toBeEnabled();
    f.leaveOnly("src/ready.ts");
    await button("Unstage src/ready.ts").click();
    await expect.element(button("Stage 1 file")).toBeEnabled();

    await subject.click();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.element(button("Commit 1 staged file")).toBeEnabled();
    expect(f.commits).toEqual([]);
    expect(f.mutations.at(-1)).toMatchObject({
      action: "stage",
      selection: { _tag: "All" },
    });
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.poll(() => f.commits).toHaveLength(1);

    await f.view.unmount();
    await fixture(["src/other.ts"]);
    await expect.element(button("Commit all 2 files")).toBeVisible();
    await filter.fill("other");
    await expect.element(button("Stage all 2 files")).toBeEnabled();
    await filter.fill("src");
    await expect.element(button("Commit all 2 files")).toBeVisible();
  });
  it("retains the commit draft on failure", async () => {
    const f = await fixture();
    await stageAll();
    await page
      .getByRole("textbox", { name: "Commit subject" })
      .fill("Keep the draft");
    f.rejectCommit(
      changesFailed("Conflict", "Commit hook rejected this message."),
    );
    await page
      .getByRole("button", { name: "Commit 1 staged file", exact: true })
      .click();
    await expect
      .element(page.getByText("Commit hook rejected this message."))
      .toBeVisible();
    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toHaveValue("Keep the draft");
    f.rejectCommit();
    await page
      .getByRole("button", { name: "Commit 1 staged file", exact: true })
      .click();
    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toHaveValue("");
    expect(f.commits).toHaveLength(2);
  });
  it.each([
    ["IdentityBlank", "This repository sets a blank name."],
    ["SigningUnavailable", "Can't find the signing key id_ed25519."],
  ] as const)(
    "offers the Git settings when a commit fails with %s",
    async (reason, detail) => {
      const openGitSettings = vi.fn();
      const f = await fixture([], { openGitSettings });
      await stageAll();
      await page
        .getByRole("textbox", { name: "Commit subject" })
        .fill("First commit");
      f.rejectCommit(repositoryRejected(reason, detail));

      await page
        .getByRole("button", { name: "Commit 1 staged file", exact: true })
        .click();
      await expect.element(page.getByText(detail)).toBeVisible();
      await page.getByRole("button", { name: "Open settings" }).click();

      expect(openGitSettings).toHaveBeenCalledOnce();
      await expect.element(page.getByText(detail)).not.toBeInTheDocument();
    },
  );
  it("re-reads the changes when a write finds them stale", async () => {
    const f = await fixture();
    f.rejectMutationsAsStale();
    const reads = f.reads();
    await page
      .getByRole("button", { name: `Stage ${path}`, exact: true })
      .click();
    await expect.element(page.getByText("The changes moved on.")).toBeVisible();
    expect(f.reads()).toBeGreaterThan(reads);
    await diffReady();
  });
  it("shows the viewed diff returned by a write without reading it again", async () => {
    const f = await fixture();
    const diffReads = f.diffReads();
    await page
      .getByRole("button", { name: `Discard unstaged ${path}`, exact: true })
      .click();
    await expect.poll(() => f.mutations.length).toBe(1);
    await diffReady();
    expect(f.mutations[0]?.viewed).toEqual({ section: "unstaged", path });
    expect(f.diffReads()).toBe(diffReads);
  });
  it("shows a file's diff again without reading it after viewing another file", async () => {
    const otherPath = "src/write-status.ts";
    const f = await fixture([otherPath]);
    const row = (file: string) =>
      page.getByRole("button", { name: `Unstaged ${file}`, exact: true });
    await diffReady();
    await row(otherPath).click();
    await expect.poll(f.diffReads).toBe(2);

    await row(path).click();

    await expect.element(row(path)).toHaveAttribute("aria-current", "true");
    await diffReady();
    expect(f.diffReads()).toBe(2);
  });
  it("keeps showing the viewed diff while it is read again after an outside edit", async () => {
    const f = await fixture();
    const shown = document.querySelector("diffs-container");
    const edited = 'export const status = "edited";\n';

    f.editOutside(
      changeDiff(path, {
        revision: "diff-edited",
        kind: "text",
        before,
        after: edited,
        patch: patch.replace(
          '+export const status = "new";',
          `+${edited.trim()}`,
        ),
      }),
    );
    f.emitChange();

    await expect.element(page.getByText('"edited"')).toBeVisible();
    expect(shown?.isConnected).toBe(true);
  });
  it("drops the diffs written for earlier revisions of the viewed file", async () => {
    const f = await fixture();
    for (const write of [1, 2, 3, 4]) {
      await page
        .getByRole("button", { name: `Discard unstaged ${path}`, exact: true })
        .click();
      await expect.poll(() => f.mutations.length).toBe(write);
      await diffReady();
    }
    const cachedDiffs = f.queryClient.getQueryCache().findAll({
      predicate: ({ queryKey, state }) =>
        queryKey[3] === RepositoryChangesApi.diff._tag &&
        state.data !== undefined,
    });
    expect(cachedDiffs.length).toBeLessThanOrEqual(2);
  });
  it("reads the viewed diff again when Refresh follows a failed read", async () => {
    const f = await fixture([], { rejectDiffs: true });
    await expect
      .element(page.getByRole("alert"))
      .toMatchTextContent("Rebase stopped responding.");
    const diffReads = f.diffReads();
    f.acceptDiffs();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await diffReady();
    await expect.poll(f.diffReads).toBeGreaterThan(diffReads);
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  });
  it("clears only the submitted amend draft and keeps the normal draft on reopen", async () => {
    const f = await fixture();
    const subject = page.getByLabelText("Commit subject");
    const description = page.getByLabelText("Commit description");
    const amend = page.getByRole("checkbox", { name: "Amend last commit" });
    await subject.fill("Next commit");
    await description.fill("Work in progress");
    await amend.click();
    await expect.element(subject).toHaveValue("Old commit message");
    await subject.fill("Revised commit");
    await page.getByRole("button", { name: "Amend commit" }).click();

    await expect.element(amend).not.toBeChecked();
    await expect.element(subject).toHaveValue("Next commit");
    await expect.element(description).toHaveValue("Work in progress");

    await f.view.unmount();
    await fixture([], { repositoryId: f.repositoryId, draftKey: f.draftKey });
    await expect.element(subject).toHaveValue("Next commit");
    await expect.element(description).toHaveValue("Work in progress");
    await amend.click();
    await expect.element(subject).toHaveValue("Old commit message");
  });
  it("amends without reporting its own HEAD move as an outside change", async () => {
    const f = await fixture([], {
      staged: [changedFile("src/other.ts")],
    });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await page.getByRole("checkbox", { name: "Amend last commit" }).click();
    await expect.element(subject).toHaveValue("Old commit message");
    const release = f.holdWrites();
    await page
      .getByRole("button", { name: "Amend commit", exact: true })
      .click();
    await expect.poll(() => f.commits.length).toBe(1);
    const reads = f.reads();
    f.emitChange();
    await expect.poll(f.reads).toBeGreaterThan(reads);
    await expect.poll(() => f.queryClient.isFetching()).toBe(0);
    release();
    await expect
      .element(page.getByRole("checkbox", { name: "Amend last commit" }))
      .not.toBeChecked();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  });
  it("shows Amend on while the server holds files taken out of the last commit", async () => {
    const f = await fixture([], { amending: true });
    const amend = page.getByRole("checkbox", { name: "Amend last commit" });
    await expect.element(amend).toBeChecked();
    const reject = f.holdWrites();
    await amend.click();
    await expect.poll(() => f.amendsLeft).toHaveLength(1);
    reject(repositoryRejected("Busy", "The Git index is locked."));
    await expect
      .element(page.getByText("Couldn't turn off Amend"))
      .toBeVisible();
    await expect.element(amend).toBeChecked();

    await amend.click();

    await expect.element(amend).not.toBeChecked();
    expect(f.amendsLeft).toHaveLength(2);
  });
  it.each(["another commit", "another branch at the same commit"])(
    "stops Amend on %s without touching what is staged there",
    async (elsewhere) => {
      const f = await fixture([], { amending: true });
      const amend = page.getByRole("checkbox", { name: "Amend last commit" });
      await expect.element(amend).toBeChecked();

      if (elsewhere === "another commit") {
        f.advanceHead("Commit from a terminal");
        f.emitChange();
      } else f.switchBranch("refs/heads/other");

      await expect.element(amend).not.toBeChecked();
      await expect
        .element(page.getByText("Amend stopped because HEAD changed"))
        .toBeVisible();
      expect(f.amendsLeft).toEqual([]);
    },
  );
  it("lets Amend be turned off after the amend read fails", async () => {
    const f = await fixture();
    f.rejectAmendReads();
    const amend = page.getByRole("checkbox", { name: "Amend last commit" });
    await amend.click();
    await expect
      .element(page.getByRole("alert"))
      .toMatchTextContent("There is no commit to amend.");
    await expect.element(amend).toBeEnabled();
    await amend.click();
    await expect.element(amend).not.toBeChecked();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    await diffReady();
  });
  it("locks every write while one is running", async () => {
    const f = await fixture([], {
      staged: [changedFile("src/other.ts")],
    });
    await page
      .getByRole("textbox", { name: "Commit subject" })
      .fill("Ready to commit");
    const release = f.holdWrites();
    const stage = page.getByRole("button", {
      name: `Stage ${path}`,
      exact: true,
    });
    await stage.click();
    await expect.element(stage).toBeDisabled();
    const commit = page.getByRole("button", { name: "Commit 1 staged file" });
    await expect.element(commit).toBeDisabled();
    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toBeEnabled();
    release();
    await expect.element(commit).toBeEnabled();

    const committed = f.holdWrites();
    await commit.click();
    await expect
      .element(page.getByRole("button", { name: "Committing…", exact: true }))
      .toBeDisabled();
    committed();
  });
  it("restores a draft typed just before the panel closed", async () => {
    const f = await fixture();
    await page
      .getByRole("textbox", { name: "Commit subject" })
      .fill("Unsent message");
    await f.view.unmount();
    await fixture([], { repositoryId: f.repositoryId, draftKey: f.draftKey });
    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toHaveValue("Unsent message");
  });
  it("keeps a draft on the branch it was written on and offers it on the next one", async () => {
    const draftKey = crypto.randomUUID();
    localStorage.setItem(
      `rebase:commit-draft:v1:${draftKey}`,
      JSON.stringify({ subject: "Saved before", description: "Why" }),
    );
    const f = await fixture([], { draftKey });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const description = page.getByLabelText("Commit description");
    const offer = page.getByRole("button", { name: "Use draft from main" });
    await expect.element(subject).toHaveValue("Saved before");
    await expect.element(offer).not.toBeInTheDocument();

    f.switchBranch("refs/heads/topic");
    await expect.element(subject).toHaveValue("");
    await expect.element(offer).toBeVisible();
    f.switchBranch("refs/heads/main");
    await expect.element(subject).toHaveValue("Saved before");
    f.switchBranch("refs/heads/topic");
    await offer.click();

    await expect.element(subject).toHaveValue("Saved before");
    await expect.element(description).toHaveValue("Why");
    await expect.element(subject).toHaveFocus();
    f.switchBranch("refs/heads/main");
    await expect.element(subject).toHaveValue("");
  });
  it("keeps the draft another window wrote for another branch", async () => {
    const draftKey = crypto.randomUUID();
    const key = `rebase:commit-draft:v1:${draftKey}`;
    const f = await fixture([], { draftKey });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await subject.fill("Written here");
    localStorage.setItem(
      key,
      JSON.stringify({
        latest: "refs/heads/topic",
        drafts: {
          "refs/heads/main": { subject: "Written here", description: "" },
          "refs/heads/topic": { subject: "Written there", description: "" },
        },
      }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key }));
    await subject.fill("Written here again");

    f.switchBranch("refs/heads/topic");

    await expect.element(subject).toHaveValue("Written there");
  });
  it("moves focus to the next file after staging one from the keyboard", async () => {
    await fixture(["src/second.ts"]);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    button(`Stage ${path}`).element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(button("Unstaged src/second.ts")).toHaveFocus();

    button("Stage src/second.ts").element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(button("Collapse unstaged")).toHaveFocus();
  });
  it("opens the next file, or the one before the last, when the open one is staged", async () => {
    await fixture(["src/second.ts", "src/third.ts", "src/a-first.ts"]);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const opened = async (name: string) => {
      const row = button(`Unstaged ${name}`);
      await expect.element(row).toHaveAttribute("aria-current", "true");
      await expect.element(row).toHaveAttribute("aria-pressed", "true");
      await expect.element(row).toHaveFocus();
    };
    await button("Unstaged src/second.ts").click();

    await button("Stage src/second.ts").click();
    await opened("src/third.ts");
    await userEvent.keyboard(" ");
    await opened(path);
  });
  it("opens the first match while the filter hides the open file", async () => {
    await fixture(["README.md"]);
    const row = (name: string) =>
      page.getByRole("button", { name: `Unstaged ${name}`, exact: true });
    const filter = page.getByRole("textbox", { name: "Filter changed files" });
    await row(path).click();

    await filter.fill("read");
    await expect.element(row(path)).toHaveAttribute("aria-current", "true");
    await filter.fill("readme");
    await expect
      .element(row("README.md"))
      .toHaveAttribute("aria-current", "true");
    await filter.fill("nothing");
    await expect
      .element(page.getByRole("button", { name: "Next hunk" }))
      .not.toBeInTheDocument();
    await filter.fill("");

    await expect.element(row(path)).toHaveAttribute("aria-current", "true");
  });
  it("keeps focus in the diff after its last hunk, so a second Delete discards nothing", async () => {
    const f = await fixture(["src/second.ts"]);
    page.getByRole("listbox", { name: "Changed lines" }).element().focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    f.leaveOnly("src/second.ts");
    await userEvent.keyboard("{Delete}");
    await expect
      .element(
        page.getByRole("button", {
          name: "Unstaged src/second.ts",
          exact: true,
        }),
      )
      .toHaveAttribute("aria-current", "true");
    await expect
      .element(page.getByRole("region", { name: "File diff" }))
      .toHaveFocus();

    await userEvent.keyboard("{Delete}");

    await expect.element(page.getByText("1 hunk")).toBeVisible();
    expect(f.mutations).toHaveLength(1);
  });
  it("keeps focus in Changes after its last hunk is staged beside a hidden file list", async () => {
    const f = await fixture();
    f.view.container.style.width = "500px";
    await page.getByRole("button", { name: "Next hunk" }).click();
    const stage = page.getByRole("button", { name: "Stage hunk" });
    stage.element().focus();

    await userEvent.keyboard("{Enter}");

    await expect
      .element(page.getByRole("region", { name: "File diff" }))
      .toHaveFocus();
  });
  it("keeps focus in the subject while a commit runs and after it fails", async () => {
    const f = await fixture();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await subject.fill("Ready");
    const release = f.holdWrites();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.element(subject).toHaveAttribute("readonly");
    await expect.element(subject).toHaveFocus();
    release(changesFailed("Conflict", "The hook said no."));
    await expect.element(subject).not.toHaveAttribute("readonly");
    await expect.element(subject).toHaveFocus();

    const releaseAgain = f.holdWrites();
    await page.getByRole("button", { name: "Commit 1 file" }).click();
    await expect.poll(() => document.activeElement).toBe(document.body);
    releaseAgain(changesFailed("Conflict", "The hook said no."));
    await expect.element(subject).toHaveFocus();
  });
  it("commits with Ctrl+Enter and shows the subject length only past 72 characters", async () => {
    const f = await fixture();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const usual = "a".repeat(72);
    const longSubject = "a".repeat(73);
    await subject.fill(usual);
    await expect.element(page.getByText("72")).not.toBeInTheDocument();
    await subject.fill(longSubject);
    await expect.element(page.getByText("73", { exact: true })).toBeVisible();
    (subject.element() as HTMLInputElement).focus();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.poll(() => f.commits).toHaveLength(1);
    expect(f.commits[0]?.message).toBe(longSubject);
  });
});

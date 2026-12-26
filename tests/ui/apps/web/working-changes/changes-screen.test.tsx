import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type {
  RouteFailure,
  RouteInput,
} from "#contracts/environment-connection/environment-route.contract.ts";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  type GitIdentity,
  GitIdentityApi,
} from "#contracts/git-identity/git-identity.contract.ts";
import {
  changesFailed,
  type MutateChanges,
  type ReadChangeDiff,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import {
  type OperationStarted,
  RepositoryOperationsApi,
  type UndoMove,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type PullBranch,
  RepositoryPullApi,
} from "#contracts/repository-pull/repository-pull.contract.ts";
import {
  type PushBranch,
  RepositoryPushApi,
} from "#contracts/repository-push/repository-push.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  RepositoryStashesApi,
  type SaveStash,
} from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  branchUpToDate,
  changeDiff,
  changedFile,
  discardedChanges,
  fetchStatus,
  mainPath,
  remoteBranchUpdated,
  remoteCommitId,
  remoteSyncRefs,
  repositoryChanges,
  repositoryId,
  repositoryOperation,
  repositoryScope,
  upstream,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { availableCommands } from "#web/features/commands/commands.ts";
import { useOperationStart } from "#web/features/operation-recovery/use-operation.ts";
import { WorkingChanges } from "#web/features/working-changes/working-changes.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const path = "notes.txt";
const committedOid = "d".repeat(40);
const rebasedOid = "e".repeat(40);
const before = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\n";
const after = before.replace("b\n", "B\n").replace("k\n", "K\n");
const firstHunk = "@@ -1,5 +1,5 @@\n a\n-b\n+B\n c\n d\n e\n";
const lastHunk = "@@ -8,5 +8,5 @@\n h\n i\n j\n-k\n+K\n l\n";

describe("changes screen", () => {
  it.each(["stage", "discard"])(
    "%ss only the hunk its button belongs to",
    async (action) => {
      const f = await fixture();

      await page
        .getByRole("button", { name: new RegExp(`^${action} hunk 2$`, "i") })
        .click();

      await expect
        .poll(() => f.mutated)
        .toHaveBeenCalledWith(
          expect.objectContaining({
            action,
            selection: expect.objectContaining({ lines: ["-11", "+11"] }),
          }),
        );
    },
  );

  it("moves focus to the hunk that follows a staged one", async () => {
    const write = Promise.withResolvers<void>();
    await fixture({ writeGate: write.promise });
    const stage = page.getByRole("button", { name: "Stage hunk 2" });
    await expect.element(stage).toBeEnabled();
    stage.element().focus();

    await userEvent.keyboard("{Enter}");

    await expect.poll(() => document.activeElement).toBe(document.body);
    write.resolve();
    await expect.element(stage).toHaveFocus();
  });

  it("shows whole rows after leaving tree view", async () => {
    await fixture({ height: 260 });
    await expect
      .element(page.getByRole("button", { name: "Stage hunk 2" }))
      .toBeInTheDocument();

    await page.getByRole("button", { name: "Tree view" }).click();

    const list = page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .element()
      .closest<HTMLElement>(".overflow-auto");
    await expect.poll(() => list?.scrollHeight).toBe(36);
    expect(list?.clientHeight).toBe(36);
  });

  it("opens a long list at the selected file", async () => {
    await fixture({
      height: 260,
      otherPaths: Array.from({ length: 20 }, (_, index) => `src/${index}.ts`),
    });
    await expect
      .element(page.getByRole("button", { name: "Stage hunk 2" }).first())
      .toBeInTheDocument();

    const row = page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .element();
    const list = row.closest(".overflow-auto");
    expect(row.getBoundingClientRect().top).toBe(
      list?.getBoundingClientRect().top,
    );
  });

  it("brings the selected file back into view when tree view changes", async () => {
    await fixture({
      height: 260,
      otherPaths: Array.from({ length: 20 }, (_, index) => `src/${index}.ts`),
    });
    const row = page.getByRole("button", {
      name: "Unstaged src/1.ts",
      exact: true,
    });
    await row.click();
    const list = row.element().closest(".overflow-auto");
    list?.scrollTo({ top: list.scrollHeight });
    await expect.element(row).not.toBeInViewport();

    await page.getByRole("button", { name: "Tree view" }).click();

    await expect.element(row).toBeInViewport();
  });

  it("stages a hunk by its real lines when the diff is only a part of the file", async () => {
    const f = await fixture({
      diff: { kind: "partial", before: null, after: null },
    });
    await page.getByRole("button", { name: "Stage hunk 2" }).click();

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: expect.objectContaining({
            _tag: "Lines",
            lines: ["-11", "+11"],
          }),
        }),
      );
  });

  it("reads the files of a folder like any other file and keeps the folder selected", async () => {
    const inFolder = "src/other.ts";
    const f = await fixture({ otherPaths: ["src/one.ts", inFolder] });
    const folder = page.getByRole("button", { name: "Folder src/" });
    await folder.click();
    await expect
      .element(page.getByRole("button", { name: "Stage file src/one.ts" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: `Stage file ${path}` }))
      .not.toBeInTheDocument();

    await page.getByRole("button", { name: "Next hunk", exact: true }).click();
    await page.getByRole("button", { name: "Next hunk", exact: true }).click();
    await page
      .getByRole("button", { name: "Next hunk, in the next file" })
      .click();
    await expect.element(folder).toHaveAttribute("aria-current", "true");
    await page.getByRole("button", { name: `Stage file ${inFolder}` }).click();
    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: { _tag: "Files", paths: [inFolder] },
        }),
      );
  });

  it("selects changed lines and steps hunks with the keyboard", async () => {
    const f = await fixture();
    const lines = page.getByRole("listbox", { name: "Changed lines" });
    await expect.element(lines).toBeVisible();
    lines.element().focus();

    await userEvent.keyboard("{ArrowDown}{Shift>}{ArrowDown}{/Shift}");
    const selected = page.getByRole("button", { name: "Stage 2 lines" });
    await expect.element(selected).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Discard 2 lines" }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(selected).not.toBeInTheDocument();
    await userEvent.keyboard("{Alt>}{ArrowDown}{ArrowDown}{/Alt}");
    await expect.element(page.getByText("Hunk 2 of 2")).toBeInTheDocument();
    await expect.element(selected).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}");
    await page.getByRole("button", { name: "Stage line" }).click();

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: expect.objectContaining({ lines: ["-11"] }),
        }),
      );
  });

  it("shows the selected line again before Delete discards it", async () => {
    const text = Array.from({ length: 120 }, (_, i) => `line ${i + 1}\n`);
    const old = text.join("");
    const f = await fixture({
      diff: {
        before: old,
        after: old.replace("line 1\n", "first\n"),
        patch: `@@ -1,120 +1,120 @@\n-line 1\n+first\n${text
          .slice(1)
          .map((line) => ` ${line}`)
          .join("")}`,
      },
    });
    const lines = page.getByRole("listbox", { name: "Changed lines" });
    await expect.element(lines).toBeVisible();
    lines.element().focus();
    await userEvent.keyboard("{ArrowDown}");
    const discard = page.getByRole("button", { name: "Discard line" });
    await expect.element(discard).toBeInViewport();
    const scroller = lines.element().closest(".overflow-auto");
    scroller?.scrollTo({ top: 1_500 });
    await expect.element(discard).not.toBeInViewport();

    await userEvent.keyboard("{Delete}");
    await expect.element(discard).toBeInViewport();
    expect(f.mutated).not.toHaveBeenCalled();
    await userEvent.keyboard("{Delete}");

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "discard",
          selection: expect.objectContaining({ lines: ["-1"] }),
        }),
      );
  });

  it("discards the hunk it stepped to and not the focused file", async () => {
    const f = await fixture();
    await expect
      .element(page.getByRole("listbox", { name: "Changed lines" }))
      .toBeVisible();
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click();

    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}{Delete}");

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "discard",
          selection: expect.objectContaining({ _tag: "Lines" }),
        }),
      );
  });

  it("opens the diff of a file clicked in a narrow file list and commits from both", async () => {
    await fixture({ width: 500, otherPaths: ["src/other.ts"] });
    const diff = page.getByRole("region", { name: `Diff of ${path}` });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await page.getByRole("button", { name: "Files pane" }).click();
    await expect.element(diff).not.toBeInTheDocument();
    await expect.element(subject).toBeVisible();

    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click();

    await expect.element(diff).toBeVisible();
    await expect.element(subject).toBeVisible();
    await expect
      .element(page.getByRole("region", { name: "Working changes" }))
      .toHaveFocus();
  });

  it("keeps the selected files while another one is read", async () => {
    await fixture({ otherPaths: ["one.ts", "two.ts"] });
    const row = (name: string) =>
      page.getByRole("button", { name: `Unstaged ${name}`, exact: true });
    await row("one.ts").click();
    await row("two.ts").click({ modifiers: ["ControlOrMeta"] });

    await page
      .getByRole("article", { name: path })
      .click({ position: { x: 5, y: 60 } });

    await expect.element(row(path)).toHaveAttribute("aria-current", "true");
    await expect.element(row(path)).toHaveAttribute("aria-pressed", "false");
    await expect.element(row("one.ts")).toHaveAttribute("aria-pressed", "true");
    await expect.element(row("two.ts")).toHaveAttribute("aria-pressed", "true");
  });

  it("stages a chosen folder or selection before a commit takes every file", async () => {
    const f = await fixture({ otherPaths: ["src/one.ts", "src/two.ts"] });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await expect.element(button("Commit all")).toBeVisible();
    await button(`Unstaged ${path}`).click();
    await button("Unstaged src/one.ts").click({ modifiers: ["ControlOrMeta"] });
    await expect.element(button("Commit all")).not.toBeInTheDocument();

    await button("Folder src/").click();
    await button("Stage").click();

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: { _tag: "Files", paths: ["src/one.ts", "src/two.ts"] },
        }),
      );
  });

  it("offers the actions of an only hunk once it was stepped to", async () => {
    await fixture({
      diff: { after: before.replace("b\n", "B\n"), patch: firstHunk },
      otherPaths: ["one.ts"],
    });
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click();
    const stage = page.getByRole("button", { name: /^Stage hunk/ });
    await expect
      .element(page.getByRole("button", { name: `Stage file ${path}` }))
      .toBeEnabled();
    await expect.element(stage).not.toBeInTheDocument();

    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");

    await expect.element(stage).toBeVisible();
  });

  it("adds a folder to the selection and acts only on the selected files the filter shows", async () => {
    const f = await fixture({ otherPaths: ["src/one.ts", "src/two.ts"] });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button(`Unstaged ${path}`).click();
    await button("Folder src/").click({ modifiers: ["ControlOrMeta"] });
    await expect.element(button("Stage").first()).toBeVisible();

    await page
      .getByRole("textbox", { name: "Filter changed files" })
      .fill("two");
    await button("Stage").first().click();

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: { _tag: "Files", paths: ["src/two.ts"] },
        }),
      );
  });

  it("heads the staged files where they follow the unstaged ones", async () => {
    await fixture({ stagedPaths: ["one.ts", "two.ts"] });
    const diffs = page.getByRole("region", { name: "Changed file diffs" });

    await expect
      .element(
        diffs
          .getByRole("article", { name: "one.ts" })
          .getByRole("heading", { name: "Staged" }),
      )
      .toBeInTheDocument();
    expect(
      diffs.getByRole("heading", { name: /^Staged/ }).elements(),
    ).toHaveLength(1);
  });

  it("keeps the staged selection when one unstaged file is left in the other", async () => {
    await fixture({
      otherPaths: ["one.ts"],
      stagedPaths: ["kept.ts", "kept-too.ts"],
    });
    const row = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const add = { modifiers: ["ControlOrMeta" as const] };
    await row("Staged kept.ts").click();
    await row("Staged kept-too.ts").click(add);
    await row(`Unstaged ${path}`).click(add);
    await row("Unstaged one.ts").click(add);
    await row("Unstaged one.ts").click(add);

    for (const name of ["Staged kept.ts", "Staged kept-too.ts"])
      await expect.element(row(name)).toHaveAttribute("aria-pressed", "true");
  });

  it("starts a selection from the shown file when the filter hides the selected ones", async () => {
    await fixture({ otherPaths: ["one.ts", "two-a.ts", "two-b.ts"] });
    const row = (name: string) =>
      page.getByRole("button", { name: `Unstaged ${name}`, exact: true });
    const filter = page.getByRole("textbox", { name: "Filter changed files" });
    await row("one.ts").click();
    await filter.fill("two");
    await expect.element(row("one.ts")).not.toBeInTheDocument();
    await row("two-b.ts").click({ modifiers: ["ControlOrMeta"] });
    await filter.fill("");

    await expect
      .element(row("two-b.ts"))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(row("one.ts"))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("discards nothing when Delete is pressed on a folder beside a list without a selection", async () => {
    const f = await fixture({ stagedPaths: ["src/one.ts"] });
    const folder = page.getByRole("button", {
      name: "Folder src/",
      exact: true,
    });
    await expect.element(folder).toBeVisible();
    folder.element().focus();
    await userEvent.keyboard("{Delete}");
    await folder.click();
    await expect
      .element(page.getByRole("button", { name: "Unstage file src/one.ts" }))
      .toBeVisible();
    expect(f.mutated).not.toHaveBeenCalled();
  });

  it("offers commands for the selected files beside those for all files", async () => {
    const f = await fixture({ otherPaths: ["one.ts", "two.ts"] });
    const row = (name: string) =>
      page.getByRole("button", { name: `Unstaged ${name}`, exact: true });
    const command = (label: string) =>
      availableCommands().find((listed) => listed.label === label);
    await row("one.ts").click();
    await row("two.ts").click({ modifiers: ["ControlOrMeta"] });
    await expect
      .poll(() => command("Stage 2 selected files")?.enabled)
      .toBe(true);
    expect(command("Discard 2 selected files")).toBeDefined();
    expect(command("Stage all 3 files")).toBeDefined();

    command("Stage 2 selected files")?.run();

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: { _tag: "Files", paths: ["one.ts", "two.ts"] },
        }),
      );
  });

  it("names the side of the selected files while both sides have some", async () => {
    await fixture({
      otherPaths: ["one.ts", "two.ts"],
      stagedPaths: ["three.ts", "four.ts"],
    });
    const select = (name: string, first = false) =>
      page
        .getByRole("button", { name, exact: true })
        .click(first ? {} : { modifiers: ["ControlOrMeta"] });
    await select("Unstaged one.ts", true);
    await select("Unstaged two.ts");
    await select("Staged three.ts");
    await select("Staged four.ts");

    await expect
      .poll(() =>
        availableCommands()
          .map(({ label }) => label)
          .filter((label) => /^Stash 2/.test(label))
          .toSorted(),
      )
      .toEqual([
        "Stash 2 selected staged files…",
        "Stash 2 selected unstaged files…",
      ]);
  });

  it("says how many files the filter shows beside the hidden file list", async () => {
    await fixture({ width: 500, otherPaths: ["one.ts", "two.ts"] });
    await page.getByRole("button", { name: "Files pane" }).click();
    await page.getByPlaceholder("Filter files").fill("one");
    await page
      .getByRole("button", { name: "Unstaged one.ts", exact: true })
      .click();

    await expect
      .element(page.getByRole("button", { name: "Files pane, 1 of 3" }))
      .toMatchTextContent(/1\/3/);
  });

  it("shows the stash name field when a stash starts beside a hidden file list", async () => {
    await fixture({ width: 500 });
    const stash = () =>
      availableCommands().find(({ label }) => label === "Stash all…");
    await expect.poll(() => stash()?.enabled).toBe(true);

    stash()?.run();

    await expect
      .element(page.getByRole("textbox", { name: "Stash name" }))
      .toHaveFocus();
  });

  it("reads a file again from its own failure", async () => {
    const f = await fixture({ otherPaths: ["one.ts"], failedPath: "one.ts" });
    const failed = page.getByRole("article", { name: "one.ts" });
    await expect.element(failed.getByRole("alert")).toBeVisible();
    await expect
      .element(page.getByRole("article", { name: path }).getByRole("alert"))
      .not.toBeInTheDocument();

    f.readFailedPath();
    await failed.getByRole("button", { name: "Retry" }).click();

    await expect
      .element(failed.getByRole("button", { name: "Stage hunk 2" }))
      .toBeInTheDocument();
  });

  it("finds in the marked file from the controls above another one", async () => {
    await fixture({ otherPaths: ["one.ts"] });
    const marked = page.getByRole("article", { name: "one.ts" });
    await marked.click({ position: { x: 5, y: 60 } });
    await expect.element(marked).toHaveAttribute("aria-current", "true");

    await page
      .getByRole("article", { name: path })
      .getByRole("button", { name: "View options" })
      .click();
    await page.getByRole("menuitem", { name: /^Find in one.ts/ }).click();

    await expect
      .element(marked.getByRole("textbox", { name: "Find in file" }))
      .toHaveFocus();
  });

  it("moves an open search with its text to the file it is opened in", async () => {
    await fixture({ otherPaths: ["one.ts"] });
    const row = (name: string) =>
      page.getByRole("button", { name: `Unstaged ${name}`, exact: true });
    const field = page.getByRole("textbox", { name: "Find in file" });
    await row(path).click();
    await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
    await field.fill("B");

    await row("one.ts").click();
    await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");

    await expect.element(field).toHaveValue("B");
    await expect
      .element(
        page
          .getByRole("article", { name: "one.ts" })
          .getByRole("textbox", { name: "Find in file" }),
      )
      .toHaveFocus();
  });

  it("stages no hunks while whitespace is hidden", async () => {
    await fixture();
    const stage = page.getByRole("button", { name: "Stage hunk 1" });
    await expect.element(stage).toBeVisible();

    await page.getByRole("button", { name: "View options" }).click();
    await page
      .getByRole("menuitemcheckbox", { name: "Ignore whitespace" })
      .click();
    await userEvent.keyboard("{Escape}");
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click();
    await expect.element(stage).not.toBeInTheDocument();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await expect
      .element(page.getByRole("region", { name: `Diff of ${path}` }))
      .toHaveFocus();
    await page.getByRole("button", { name: "Show whitespace" }).click();

    await expect.element(stage).toBeVisible();
  });

  it("shows a long file on request and a mode change by itself", async () => {
    const f = await fixture({
      diff: {
        kind: "large",
        before: null,
        after: null,
        showable: true,
        mode: { before: "100644", after: "100755" },
      },
    });
    await expect.element(page.getByText(/^Mode 100/)).toBeVisible();

    await page.getByRole("button", { name: "Show anyway" }).click();

    await expect
      .poll(() => f.read)
      .toHaveBeenCalledWith(expect.objectContaining({ path, whole: true }));
  });

  it("offers to stage, but not to discard or stash, during a merge", async () => {
    const f = await fixture();
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button(`Discard unstaged ${path}`).click();
    await expect
      .element(page.getByRole("button", { name: "Undo discard" }))
      .toBeVisible();

    f.startMerge();

    await expect
      .element(page.getByRole("status").filter({ hasText: "Discarded" }))
      .toMatchTextContent(`Discarded ${path}. Merge in progress`);
    for (const name of [
      `Discard unstaged ${path}`,
      "Discard hunk 1",
      "Stash all…",
    ])
      await expect.element(button(name)).not.toBeInTheDocument();
    for (const name of [`Stage ${path}`, "Stage hunk 1", "Stage all"])
      await expect.element(button(name).first()).toBeEnabled();
    const row = button(`Unstaged ${path}`);
    await row.click();
    await userEvent.keyboard("{Control>}z{/Control}");
    await row.click({ button: "right" });
    await expect
      .element(page.getByRole("menuitem", { name: "Stage" }))
      .toBeVisible();
    for (const name of ["Discard", "Stash"])
      await expect
        .element(page.getByRole("menuitem", { name }))
        .not.toBeInTheDocument();
    expect(f.undone).not.toHaveBeenCalled();
  });

  it("opens the file's menu from its name above the diff with the keyboard", async () => {
    await fixture();
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click();
    const name = page
      .getByRole("group", { name: "Diff display controls" })
      .getByRole("button", { name: `${path} actions` });
    name.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("menuitem", { name: "Copy path" }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(name).toHaveFocus();
  });

  it("closes a stash being named when Amend starts and offers none until it ends", async () => {
    await fixture();
    const amend = page.getByRole("checkbox", { name: "Amend" });
    const name = page.getByRole("textbox", { name: "Stash name" });
    await page.getByRole("button", { name: "Stash all…" }).click();
    await expect.element(name).toBeVisible();

    await amend.click();

    await expect.element(name).not.toBeInTheDocument();
    for (const hidden of ["Stash all…", "Commit and push"])
      await expect
        .element(page.getByRole("button", { name: hidden }))
        .not.toBeInTheDocument();
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click({ button: "right" });
    const stash = page.getByRole("menuitem", { name: "Stash" });
    await expect.element(stash).toHaveAttribute("aria-disabled", "true");
    await expect.element(stash).toMatchTextContent("Amend is on");
    await userEvent.keyboard("{Escape}");
    await amend.click();
    await expect.element(name).not.toBeInTheDocument();
  });

  it.each(["Staged", "Stopped"] as const)(
    "leaves Amend when an operation started elsewhere ends as %s",
    async (outcome) => {
      await fixture({ outcome });
      const amend = page.getByRole("checkbox", { name: "Amend" });
      const start = page.getByRole("button", { name: "Start revert" });
      await amend.click();
      await expect.element(amend).toBeChecked();

      await start.click();

      await expect.element(amend).not.toBeChecked();
      await amend.click();
      await expect.element(amend).toBeChecked();
    },
  );

  it("stages and stashes from the header only the files the filter shows", async () => {
    const f = await fixture({ otherPaths: ["src/other.ts"] });
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const filter = page.getByRole("textbox", { name: "Filter changed files" });
    await expect.element(button("Stage all")).toBeEnabled();

    await filter.fill("nothing");
    await expect.element(page.getByText("No matching files")).toBeVisible();
    await expect.element(button("Stage shown")).not.toBeInTheDocument();

    await filter.fill("NOTES");
    await button("Stage shown").click();
    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: { _tag: "Files", paths: [path] },
        }),
      );
    await button("Collapse unstaged").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Stash shown…" }).click();
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => f.stashed)
      .toHaveBeenCalledWith(expect.objectContaining({ paths: [path] }));
  });

  it("stashes staged and unstaged files together from the header", async () => {
    const f = await fixture({ stagedPaths: [path, "ready.ts"] });
    await page.getByRole("button", { name: "Stash all…" }).click();
    await expect
      .element(page.getByText("Staged and unstaged · 2 files"))
      .toBeVisible();
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(f.stashed).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => f.stashed)
      .toHaveBeenCalledWith(
        expect.objectContaining({ section: "all", paths: [path, "ready.ts"] }),
      );
  });

  it("does not undo an older discard with Ctrl+Z after a stash", async () => {
    const f = await fixture();
    const undo = page.getByRole("button", { name: "Undo discard" });
    await page
      .getByRole("button", { name: `Discard unstaged ${path}`, exact: true })
      .click();
    await expect.element(undo).toHaveAttribute("aria-keyshortcuts");

    await page.getByRole("button", { name: "Stash all…" }).click();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => f.stashed).toHaveBeenCalled();

    await expect.element(undo).not.toHaveAttribute("aria-keyshortcuts");
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(f.undone).not.toHaveBeenCalled();
  });

  it("offers no stash before the first commit", async () => {
    await fixture({ head: null });
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click({ button: "right" });
    await expect
      .element(page.getByRole("menuitem", { name: "Discard" }))
      .toBeVisible();
    expect(page.getByRole("menuitem", { name: "Stash" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Stash all…" }).query()).toBeNull();
  });

  it("asks for a subject before committing, then goes to the description, which empties once committed", async () => {
    await fixture();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const description = page.getByRole("textbox", {
      name: "Commit description",
    });
    await page.getByRole("button", { name: "Collapse unstaged" }).click();
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.element(subject).toHaveFocus();
    await userEvent.keyboard("note{Enter}");
    await expect.element(description).toHaveFocus();

    await userEvent.keyboard("why{Control>}{Enter}{/Control}");
    await expect.element(subject).toHaveValue("");
    await expect.element(description).toHaveValue("");
  });

  it("keeps the diff readable above a long description in a short window", async () => {
    await fixture({ height: 340 });

    await page.getByRole("textbox", { name: "Commit subject" }).click();
    await page
      .getByRole("textbox", { name: "Commit description" })
      .fill("line\n".repeat(12));

    expect(
      page
        .getByRole("region", { name: `Diff of ${path}` })
        .element()
        .getBoundingClientRect().height,
    ).toBeGreaterThan(150);
  });

  it("commits and then pushes the branch", async () => {
    const f = await fixture();

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page
      .getByRole("textbox", { name: "Commit description" })
      .fill("Why it changed");
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");

    await expect
      .poll(() => f.pushed)
      .toHaveBeenCalledWith({
        repositoryId,
        worktreePath: mainPath,
        branch: "topic",
        destination: { remote: "origin", branch: "main" },
        setUpstream: false,
        mode: { _tag: "FastForward", sourceOid: committedOid },
      });
    expect(f.committed).toHaveBeenCalledWith("note\n\nWhy it changed");
  });

  it("commits with the keyboard from the diff", async () => {
    const f = await fixture();
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page
      .getByRole("region", { name: `Diff of ${path}` })
      .element()
      .focus();

    await userEvent.keyboard("{ControlOrMeta>}{Enter}{/ControlOrMeta}");

    await expect.poll(() => f.committed.mock.calls).toEqual([["note"]]);
  });

  it("pushes a new branch to origin after the commit", async () => {
    const f = await fixture({ published: false });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();

    await expect
      .poll(() => f.pushed)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          destination: { remote: "origin", branch: "topic" },
          setUpstream: true,
        }),
      );
    expect(f.committed).toHaveBeenCalledWith("note");
  });

  it.each([
    { changed: "branch", after: { branchAfterCommit: "other" } },
    { changed: "upstream", after: { upstreamAfterCommit: "fork/elsewhere" } },
  ])(
    "does not push when the $changed changed during the commit",
    async ({ after }) => {
      const f = await fixture(after);

      await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
      await page.getByRole("button", { name: "Commit and push" }).click();

      await expect
        .element(
          page.getByText("Couldn't confirm where to push after the commit."),
        )
        .toBeVisible();
      expect(f.pushed).not.toHaveBeenCalled();
    },
  );

  it("pushes and pulls its own repository when another one is opened during the commit", async () => {
    const commit = Promise.withResolvers<void>();
    const f = await fixture({ commitGate: commit.promise, remoteMoved: true });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();
    await expect.poll(() => f.committed).toHaveBeenCalled();
    await f.openRepository("other-repository");
    commit.resolve();

    await expect
      .poll(() => f.pulled)
      .toHaveBeenCalledWith({
        repositoryId,
        worktreePath: mainPath,
        branch: "topic",
        upstream: "origin/main",
      });
    expect(f.fetched).toHaveBeenCalledWith({ repositoryId, branch: "topic" });
    expect(f.pushed).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryId,
        worktreePath: mainPath,
        branch: "topic",
      }),
    );
  });

  it("goes to the subject when Commit and push is asked for without one or from outside the commit form", async () => {
    const f = await fixture();
    await expect
      .element(page.getByRole("button", { name: "Commit and push" }))
      .not.toBeInTheDocument();

    const row = page.getByRole("button", {
      name: `Unstaged ${path}`,
      exact: true,
    });
    await row.click();
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await expect.element(subject).toHaveFocus();

    await page.getByRole("textbox", { name: "Commit description" }).click();
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await expect.element(subject).toHaveFocus();

    await subject.fill("note");
    await row.click();
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await expect.element(subject).toHaveFocus();
    expect(f.committed).not.toHaveBeenCalled();
  });

  it("doesn't answer the Commit and push keys while amending", async () => {
    const f = await fixture();
    const amend = page.getByRole("checkbox", { name: "Amend" });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await amend.click();
    await subject.fill("note");
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await expect.element(amend).toBeChecked();
    expect(f.committed).not.toHaveBeenCalled();

    await amend.click();
    await subject.fill("note");
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await expect.poll(() => f.pushed).toHaveBeenCalled();
  });

  it("offers Commit and push once its repository is opened", async () => {
    const f = await fixture({ opened: false });
    const button = page.getByRole("button", { name: "Commit and push" });
    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toBeVisible();
    await expect.element(button).not.toBeInTheDocument();

    await f.openRepository(repositoryId);
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");

    await expect.element(button).toBeVisible();
  });

  it("commits, pulls and pushes a branch that is behind", async () => {
    const f = await fixture({ behind: 1 });
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");

    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");

    await expect.poll(() => f.pushed).toHaveBeenCalledOnce();
    expect(f.committed).toHaveBeenCalledOnce();
    expect(f.pulled).toHaveBeenCalledOnce();
    expect(f.committed.mock.invocationCallOrder[0]).toBeLessThan(
      f.pulled.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it.each([
    { does: "pushes the rebased commit", from: committedOid, pushes: 1 },
    { does: "keeps a later commit back", from: "9".repeat(40), pushes: 0 },
  ])("asks how to pull before a push and $does", async ({ from, pushes }) => {
    const f = await fixture({ behind: 1, rebasedFrom: from });
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();
    await expect.element(page.getByText("Push to origin/main")).toBeVisible();

    await page.getByRole("button", { name: "Rebase" }).click();

    await expect.poll(() => f.pulled).toHaveBeenCalledTimes(2);
    await expect
      .poll(() => page.getByText("Pulled and rebased topic").elements().length)
      .toBe(1 - pushes);
    expect(f.pushed.mock.calls.map(([{ mode }]) => mode)).toEqual(
      Array(pushes).fill({ _tag: "FastForward", sourceOid: rebasedOid }),
    );
  });

  it("leaves pushing a rewritten branch to the sync button", async () => {
    const f = await fixture({ behind: 1, rewritten: true });
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    const push = page.getByRole("button", { name: "Commit and push" });
    await expect.element(push).not.toBeInTheDocument();
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");

    await page.getByRole("button", { name: "Commit", exact: true }).click();

    await expect.poll(() => f.committed).toHaveBeenCalledOnce();
    expect(f.pushed).not.toHaveBeenCalled();
  });

  it("commits what was there when Commit and push was asked for, or nothing", async () => {
    const compared = Promise.withResolvers<void>();
    const f = await fixture({ behind: 1, compare: () => compared.promise });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await subject.fill("note");
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    await userEvent.keyboard(" and more");

    compared.resolve();

    await expect
      .element(page.getByRole("button", { name: "Commit and push" }))
      .toBeEnabled();
    await expect.element(subject).toHaveValue("note and more");
    expect(f.committed).not.toHaveBeenCalled();
  });

  it("compares again before Commit and push when the branch couldn't be compared", async () => {
    let reachable = false;
    const f = await fixture({
      behind: 1,
      compare: () =>
        reachable ? Promise.resolve() : Promise.reject(unanswered),
    });
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    const refused = page.getByText(
      "Nothing committed · Couldn't compare with origin/main",
    );
    await expect.element(refused).toBeVisible();
    expect(f.committed).not.toHaveBeenCalled();

    reachable = true;
    await page.getByRole("button", { name: "Retry" }).click();

    await expect.poll(() => f.pushed).toHaveBeenCalledOnce();
  });

  it("drops the failure of a commit once it succeeds", async () => {
    await fixture({
      commitFailures: [repositoryRejected("SigningUnavailable", "")],
      otherPaths: ["src/other.ts"],
    });
    const failure = page.getByRole("dialog", { name: "Couldn't commit" });
    const commit = page.getByRole("button", {
      name: "Commit all",
      exact: true,
    });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await commit.click();
    await expect
      .element(failure.getByRole("button", { name: "Open settings" }))
      .toBeVisible();
    await commit.click();

    await expect.element(failure).not.toBeInTheDocument();
  });

  it("keeps a hook's output until it is dismissed or the next commit starts", async () => {
    const output = "✖ lint-staged\n\n  src/a.ts:3  error  Unexpected any";
    await fixture({
      commitFailures: [
        repositoryRejected("GitFailed", output),
        repositoryRejected("GitFailed", output),
      ],
    });
    const problem = page.getByRole("region", { name: "Commit output" });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const commit = page.getByRole("button", {
      name: "Commit",
      exact: true,
    });

    await subject.fill("note");
    await commit.click();
    await expect.element(problem).toMatchTextContent("Unexpected any");
    await problem
      .getByRole("button", { name: "Dismiss commit output" })
      .click();
    await expect.element(problem).not.toBeInTheDocument();
    await expect.element(subject).toHaveFocus();

    await commit.click();
    await expect.element(problem).toBeVisible();
    await commit.click();
    await expect.element(problem).not.toBeInTheDocument();
    await expect.element(subject).toHaveValue("");
  });

  it.each([
    { name: "keeps the message of", landsWhenCancelled: false, left: "note" },
    { name: "reports", landsWhenCancelled: true, left: "" },
    {
      name: "reports on a detached HEAD",
      landsWhenCancelled: true,
      left: "",
      checkout: "a".repeat(40),
    },
  ])(
    "$name a cancelled commit when it landed is $landsWhenCancelled, and pushes nothing",
    async ({ landsWhenCancelled, left, checkout }) => {
      const f = await fixture({
        landsWhenCancelled,
        ...(checkout && { checkout }),
        commitGate: new Promise(() => {}),
      });
      const subject = page.getByRole("textbox", { name: "Commit subject" });
      await subject.fill("note");
      await page.getByRole("button", { name: "Commit and push" }).click();
      await expect.element(page.getByText("Running 214 tests")).toBeVisible();

      await page.getByRole("button", { name: "Cancel" }).click();

      await expect.element(subject).not.toHaveAttribute("readonly");
      await expect.element(subject).toHaveValue(left);
      await expect
        .poll(() => page.getByText(/^Committed/).elements().length)
        .toBe(landsWhenCancelled ? 1 : 0);
      expect(f.pushed).not.toHaveBeenCalled();
    },
  );

  it("keeps what is typed while a cancelled commit is checked", async () => {
    const check = Promise.withResolvers<void>();
    await fixture({
      landsWhenCancelled: true,
      commitGate: new Promise(() => {}),
      messageGate: check.promise,
    });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await subject.fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect.element(subject).not.toHaveAttribute("readonly");

    await subject.fill("next");
    check.resolve();

    await expect.element(page.getByText(/^Committed/)).toBeVisible();
    await expect.element(subject).toHaveValue("next");
  });

  it.each([
    { on: "a branch", checkout: "refs/heads/main", branch: "main" },
    { on: "a detached HEAD", checkout: "a".repeat(40), branch: null },
  ])(
    "undoes the commit it confirms on $on and gives the message back",
    async ({ checkout, branch }) => {
      const f = await fixture({ checkout });
      const subject = page.getByRole("textbox", { name: "Commit subject" });
      await subject.fill("note");
      await page.getByRole("button", { name: "Commit", exact: true }).click();
      await expect.element(page.getByText("Committed dddddddd")).toBeVisible();
      await expect.element(subject).toHaveValue("");

      await page.getByRole("button", { name: "Undo" }).click();

      await expect.element(subject).toHaveValue("note");
      expect(f.commitUndone).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "soft",
          branch,
          from: "a".repeat(40),
          to: committedOid,
        }),
      );
    },
  );

  it("asks for a missing identity, then commits and pushes", async () => {
    const f = await fixture({
      commitFailures: [repositoryRejected("IdentityMissing", "")],
    });
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    const save = page.getByRole("button", { name: "Save and commit" });
    await expect.element(name).toHaveFocus();
    await expect.element(save).toBeDisabled();

    await name.fill("Robin Vale");
    await save.click();

    await expect.poll(() => f.pushed).toHaveBeenCalled();
    expect(f.identitySaved).toHaveBeenCalledWith({
      name: "Robin Vale",
      email: "robin@example.test",
    });
    expect(f.committed).toHaveBeenCalledTimes(2);
  });

  it("splits a pasted message into subject and description", async () => {
    await fixture();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const clipboard = new DataTransfer();
    clipboard.setData(
      "text/plain",
      "Fix the rounding\r\n\r\nTotals were off.\r\nSecond line\r\n",
    );
    await subject.click();
    subject.element().dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: clipboard,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect.element(subject).toHaveValue("Fix the rounding");
    await expect
      .element(page.getByRole("textbox", { name: "Commit description" }))
      .toHaveValue("Totals were off.\nSecond line");
  });

  it("keeps the typed message when a pasted one is too long", async () => {
    await fixture();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await subject.fill("Typed");
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", `Subject\n\n${"x".repeat(28_001)}`);
    subject.element().dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: clipboard,
        bubbles: true,
        cancelable: true,
      }),
    );

    await expect
      .element(page.getByText("Couldn't paste the text"))
      .toBeVisible();
    await expect.element(subject).toHaveValue("Typed");
    await expect
      .element(page.getByRole("textbox", { name: "Commit description" }))
      .toHaveValue("");
  });

  it("does not push when the commit fails", async () => {
    const f = await fixture({
      commitFailures: [changesFailed("Conflict", "The hook said no.")],
    });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();

    await expect.element(page.getByText("The hook said no.")).toBeVisible();
    expect(f.pushed).not.toHaveBeenCalled();
  });
});

function StartRevert() {
  const { run } = useOperationStart("Reverting…");
  return (
    <button
      type="button"
      onClick={() =>
        run({
          expectedHead: committedOid,
          operation: {
            _tag: "Revert",
            commits: [committedOid],
            mainline: null,
            commit: false,
          },
        })
      }
    >
      Start revert
    </button>
  );
}

async function fixture({
  commitFailures = [] as RouteFailure<typeof RepositoryChangesApi.commit>[],
  behind = 0,
  branchAfterCommit = "topic",
  upstreamAfterCommit = "origin/main",
  published = true,
  rebasedFrom = undefined as string | undefined,
  rewritten = false,
  compare = undefined as (() => Promise<void>) | undefined,
  commitGate = Promise.resolve(),
  messageGate = Promise.resolve(),
  writeGate = Promise.resolve(),
  remoteMoved = false,
  opened = true,
  failedPath = undefined as string | undefined,
  otherPaths = [] as readonly string[],
  stagedPaths = [] as readonly string[],
  landsWhenCancelled = false,
  head = "a".repeat(40) as string | null,
  checkout = "refs/heads/main",
  diff = {} as Partial<ChangeDiff>,
  height = 700,
  width = 1100,
  outcome = undefined as OperationStarted["outcome"] | undefined,
} = {}) {
  const mutated = vi.fn<(command: MutateChanges) => void>();
  const read = vi.fn<(command: ReadChangeDiff) => void>();
  const stashed = vi.fn<(command: SaveStash) => void>();
  const committed = vi.fn<(message: string) => void>();
  const pushed = vi.fn<(command: PushBranch) => void>();
  const pulled = vi.fn<(command: PullBranch) => void>();
  const fetched =
    vi.fn<(command: RouteInput<typeof RepositoryPullApi.fetch>) => void>();
  const undone = vi.fn<() => void>();
  const commitUndone = vi.fn<(command: UndoMove) => void>();
  const identitySaved = vi.fn<(identity: GitIdentity) => void>();
  const { queryClient, publish } = testChanges();
  let operation = repositoryOperation();
  let diffGate = Promise.resolve();
  let changes = repositoryChanges({
    head,
    checkout,
    unstaged: [path, ...otherPaths].map((path) => changedFile(path)),
    staged: [
      ...stagedPaths,
      ...(outcome === undefined ? [] : ["staged.txt"]),
    ].map((path) => changedFile(path)),
  });
  let refs = remoteSyncRefs(
    "topic",
    published ? { ahead: 0, behind } : undefined,
  );
  const requests = fakeRequests(
    respond(RepositoryPushApi.remoteOnly, async () => {
      await compare?.();
      return { commits: [], leftByBranch: rewritten };
    }),
    respond(RepositoryOperationsApi.read, () => operation),
    respond(RepositoryRefsApi.read, async (query) =>
      query.repositoryId === repositoryId ? refs : remoteSyncRefs("elsewhere"),
    ),
    respond(RepositoryPullApi.fetchStatus, async () => fetchStatus()),
    respond(RepositoryPullApi.fetch, async (command) => {
      fetched(command);
      return fetchStatus();
    }),
    respond(RepositoryPullApi.pull, async (command) => {
      pulled(command);
      if (rebasedFrom !== undefined) {
        if (command.strategy === undefined)
          throw rejected({
            _tag: "PullDiverged",
            upstream: "origin/main",
            upstreamCommit: remoteCommitId,
          });
        refs = {
          ...refs,
          branches: refs.branches.map((branch) => ({
            ...branch,
            target: rebasedOid,
            upstream: upstream("origin/main", { ahead: 1 }),
          })),
        };
        return {
          outcome: "Rebased" as const,
          stashKept: false,
          moved: { branch: "topic", from: rebasedFrom, to: rebasedOid },
        };
      }
      return branchUpToDate;
    }),
    respond(RepositoryChangesApi.read, () => changes),
    respond(RepositoryChangesApi.diff, async (command) => {
      read(command);
      await diffGate;
      if (command.path === failedPath) throw unanswered;
      return changeDiff(command.path, {
        kind: "text",
        before,
        after,
        ...diff,
        patch: `--- a/${path}\n+++ b/${path}\n${diff.patch ?? firstHunk + lastHunk}`,
      });
    }),
    respond(RepositoryOperationsApi.start, () => ({
      outcome: outcome ?? "UpToDate",
      operation,
    })),
    respond(RepositoryChangesApi.undoDiscard, () => {
      undone();
      return { changes, diff: null };
    }),
    respond(RepositoryChangesApi.mutate, async (command) => {
      mutated(command);
      await writeGate;
      return {
        changes,
        diff: null,
        discarded: command.action === "discard" ? discardedChanges() : null,
      };
    }),
    respond(RepositoryStashesApi.save, (command) => {
      stashed(command);
      return { oid: committedOid };
    }),
    respond(RepositoryOperationsApi.undo, (command) => {
      commitUndone(command);
      changes = { ...changes, head: command.from, message: "" };
    }),
    respond(CommitInspectionApi.messages, async ({ oids }) => {
      await messageGate;
      return oids.map((oid) => ({
        oid,
        message: `${committed.mock.lastCall?.[0]}\n`,
      }));
    }),
    respond(GitIdentityApi.read, () => ({ email: "robin@example.test" })),
    respond(GitIdentityApi.save, ({ value }) => {
      identitySaved(value);
      return value;
    }),
    respond(RepositoryChangesApi.commit, async (command, options) => {
      committed(command.message);
      options.progress?.({ line: "Running 214 tests" });
      const cancelled = new Promise<void>((resolve) =>
        options.signal?.addEventListener("abort", () => resolve()),
      );
      await Promise.race([commitGate, cancelled]);
      if (options.signal?.aborted) {
        if (landsWhenCancelled)
          changes = {
            ...changes,
            revision: "landed",
            head: committedOid,
            checkout: checkout === head ? committedOid : changes.checkout,
          };
        throw unanswered;
      }
      const failure = commitFailures.shift();
      if (failure !== undefined) throw rejected(failure);
      const next = remoteSyncRefs(branchAfterCommit);
      refs = {
        ...next,
        branches: next.branches.map((branch) => ({
          ...branch,
          target: committedOid,
          ...(published && {
            upstream: upstream(upstreamAfterCommit, { ahead: 1, behind }),
          }),
        })),
        worktrees: [
          {
            path: mainPath,
            main: true,
            head: { branch: branchAfterCommit, commit: committedOid },
          },
        ],
      };
      changes = repositoryChanges({
        head: committedOid,
        checkout: checkout === head ? committedOid : checkout,
      });
      return { changes, diff: null };
    }),
    respond(RepositoryPushApi.push, (command) => {
      pushed(command);
      if (remoteMoved)
        throw rejected({
          _tag: "PushRejected",
          reason: "NonFastForward",
          detail: "",
        });
      return remoteBranchUpdated(command.destination);
    }),
  );
  const draftKey = crypto.randomUUID();
  const screen = (selected: string | undefined) => (
    <div style={{ height, width }}>
      <RepositoryScopeProvider
        scope={
          selected === undefined
            ? undefined
            : repositoryScope({ repositoryId: selected })
        }
      >
        <WorkingChanges
          target={{
            repositoryId,
            worktreePath: mainPath,
            draftKey,
            active: selected === repositoryId,
            current: selected === repositoryId,
          }}
          writable
        />
        {outcome === undefined ? null : <StartRevert />}
      </RepositoryScopeProvider>
    </div>
  );
  const view = await render(screen(opened ? repositoryId : undefined), {
    environment: { requests },
    queryClient,
    notifications: { currentRepositoryId: repositoryId },
  });
  return {
    undone,
    readFailedPath: () => {
      failedPath = undefined;
    },
    editOutside: () => {
      const held = Promise.withResolvers<void>();
      diffGate = held.promise;
      changes = { ...changes, revision: "edited" };
      publish([repositoryId], "Index");
      return held.resolve;
    },
    startMerge: () => {
      operation = repositoryOperation({ kind: "merge", phase: "ready" });
      publish([repositoryId], "Index");
    },
    mutated,
    read,
    stashed,
    committed,
    commitUndone,
    identitySaved,
    pushed,
    pulled,
    fetched,
    openRepository: (selected: string) => view.rerender(screen(selected)),
  };
}

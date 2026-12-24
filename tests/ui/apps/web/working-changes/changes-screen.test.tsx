import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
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
  commitId,
  discardedChanges,
  fetchStatus,
  mainPath,
  remoteBranchUpdated,
  remoteSyncRefs,
  repositoryChanges,
  repositoryId,
  repositoryOperation,
  repositoryScope,
  upstream,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
import { useOperationStart } from "#web/features/operation-recovery/use-operation.ts";
import { WorkingChanges } from "#web/features/working-changes/working-changes.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

beforeEach(() => saveNewUi(true));
afterEach(() => saveNewUi(false));

const path = "notes.txt";
const committedOid = "d".repeat(40);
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

  it("offers the hunk buttons for a deleted file", async () => {
    const f = await fixture({
      diff: { before: "a\n", after: null, patch: "@@ -1 +0,0 @@\n-a\n" },
    });

    await page.getByRole("button", { name: "Discard hunk 1" }).click();

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "discard",
          selection: expect.objectContaining({ lines: ["-1"] }),
        }),
      );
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

  it("offers a file's buttons in a folder diff only while the diff shown is current", async () => {
    const inFolder = "src/other.ts";
    const f = await fixture({ otherPaths: [inFolder] });
    await page.getByRole("button", { name: "Folder src/" }).click();
    const article = page.getByRole("article", { name: inFolder });
    const discard = article.getByRole("button", {
      name: `Discard ${inFolder}`,
    });
    const stage = article.getByRole("button", { name: `Stage ${inFolder}` });
    await expect.element(discard).toBeEnabled();

    const showDiff = f.editOutside();

    await expect.element(discard).toBeDisabled();
    await expect.element(stage).toBeDisabled();
    showDiff();
    await expect.element(discard).toBeEnabled();
    await stage.click();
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
    await expect.element(page.getByText("2 lines selected")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByText("2 lines selected"))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Alt>}{ArrowDown}{ArrowDown}{/Alt}");
    await expect.element(page.getByText("Hunk 2 of 2")).toBeInTheDocument();
    await expect
      .element(page.getByText("2 lines selected"))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown} ");

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: expect.objectContaining({ lines: ["-11"] }),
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
    const diff = page.getByRole("region", { name: "File diff" });
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    await page.getByRole("radio", { name: "Files" }).click();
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

  it("stages no hunks while whitespace is hidden", async () => {
    await fixture();
    const stage = page.getByRole("button", { name: "Stage hunk 1" });
    await expect.element(stage).toBeVisible();

    await page.getByRole("button", { name: "Hide whitespace" }).click();
    await expect.element(stage).not.toBeInTheDocument();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await expect
      .element(page.getByRole("region", { name: "File diff" }))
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
    await expect.element(page.getByText(/^Mode changed/)).toBeVisible();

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
      "Stash all",
    ])
      await expect.element(button(name)).toBeDisabled();
    for (const name of [`Stage ${path}`, "Stage hunk 1", "Stage all"])
      await expect.element(button(name)).toBeEnabled();
    const row = button(`Unstaged ${path}`);
    await row.click();
    await userEvent.keyboard("{Control>}z{/Control}");
    await row.click({ button: "right" });
    for (const name of ["Discard 1 file", "Stash"]) {
      const item = page.getByRole("menuitem", { name });
      await expect.element(item).toHaveAttribute("aria-disabled", "true");
      await expect.element(item).toMatchTextContent("Merge in progress");
    }
    expect(f.undone).not.toHaveBeenCalled();
  });

  it("closes a stash being named when Amend starts and offers none until it ends", async () => {
    await fixture();
    const amend = page.getByRole("checkbox", { name: "Amend" });
    const name = page.getByRole("textbox", { name: "Stash name" });
    await page.getByRole("button", { name: "Stash all" }).click();
    await expect.element(name).toBeVisible();

    await amend.click();

    await expect.element(name).not.toBeInTheDocument();
    for (const hidden of ["Stash all", "Commit 1 file and push"])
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
    await expect.element(button("Stage 0 shown")).toBeDisabled();
    await expect.element(button("Stash 0 shown")).toBeDisabled();

    await filter.fill("NOTES");
    await button("Stage 1 shown").click();
    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: { _tag: "Files", paths: [path] },
        }),
      );
    await button("Stash 1 shown").click();
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => f.stashed)
      .toHaveBeenCalledWith(expect.objectContaining({ paths: [path] }));
  });

  it("stashes staged and unstaged files together from the header", async () => {
    const f = await fixture({ stagedPaths: [path, "ready.ts"] });
    await page.getByRole("button", { name: "Stash all" }).click();
    await expect
      .element(page.getByText("2 files", { exact: true }))
      .toBeVisible();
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

    await page.getByRole("button", { name: "Stash all" }).click();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => f.stashed).toHaveBeenCalled();

    await expect.element(undo).not.toHaveAttribute("aria-keyshortcuts");
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(f.undone).not.toHaveBeenCalled();
  });

  it("keeps the whole file count readable beside the header buttons", async () => {
    await fixture({
      otherPaths: Array.from({ length: 900 }, (_, i) => `file-${i}.txt`),
    });
    const count = page.getByText("(901)");
    await expect.element(count).toBeVisible();
    const { scrollWidth, clientWidth } = count.element();
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });

  it("offers no stash before the first commit", async () => {
    await fixture({ head: null });
    await page
      .getByRole("button", { name: `Unstaged ${path}`, exact: true })
      .click({ button: "right" });
    await expect
      .element(page.getByRole("menuitem", { name: "Discard 1 file" }))
      .toBeVisible();
    expect(page.getByRole("menuitem", { name: "Stash" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Stash all" }).query()).toBeNull();
  });

  it("goes from the subject to the description, which closes when left empty or committed", async () => {
    await fixture();
    const subject = page.getByRole("textbox", { name: "Commit subject" });
    const description = page.getByRole("textbox", {
      name: "Commit description",
    });
    await subject.click();
    await userEvent.keyboard("{Tab}");
    await expect.element(description).toHaveFocus();
    await page.getByRole("textbox", { name: "Filter changed files" }).click();
    await expect.element(description).not.toBeInTheDocument();

    await subject.fill("note");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await expect.element(subject).toHaveValue("");
    await expect.element(description).not.toBeInTheDocument();
  });

  it("keeps the diff readable above a long description in a short window", async () => {
    await fixture({ height: 340 });

    await page.getByRole("textbox", { name: "Commit subject" }).click();
    await page
      .getByRole("textbox", { name: "Commit description" })
      .fill("line\n".repeat(12));

    expect(
      page
        .getByRole("region", { name: "File diff", exact: true })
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
    await page.getByRole("button", { name: "Commit 1 file and push" }).click();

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

  it("commits and then publishes the branch to the chosen remote", async () => {
    const f = await fixture({ published: false });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit 1 file and push" }).click();
    await page.getByRole("menuitem", { name: "Publish to fork/topic" }).click();

    await expect
      .poll(() => f.pushed)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          destination: { remote: "fork", branch: "topic" },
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
      await page
        .getByRole("button", { name: "Commit 1 file and push" })
        .click();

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
    await page.getByRole("button", { name: "Commit 1 file and push" }).click();
    await expect.poll(() => f.committed).toHaveBeenCalled();
    await f.openRepository("other-repository");
    commit.resolve();
    await page.getByRole("button", { name: "Pull", exact: true }).click();

    await expect
      .poll(() => f.pulled)
      .toHaveBeenCalledWith({
        repositoryId,
        worktreePath: mainPath,
        branch: "topic",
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

  it("offers Commit and push once its repository is opened", async () => {
    const f = await fixture({ opened: false });
    const button = page.getByRole("button", { name: /^Commit .*and push$/ });
    await expect
      .element(page.getByRole("textbox", { name: "Commit subject" }))
      .toBeVisible();
    await expect.element(button).not.toBeInTheDocument();

    await f.openRepository(repositoryId);

    await expect.element(button).toBeVisible();
  });

  it("asks for a pull instead of pushing a branch that is behind", async () => {
    await fixture({ behind: 1 });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");

    await expect
      .element(page.getByRole("button", { name: "Pull before pushing" }))
      .toBeDisabled();
    await expect
      .element(page.getByRole("button", { name: "Commit 1 file", exact: true }))
      .toBeEnabled();
  });

  it("drops the failure of a commit once it succeeds", async () => {
    await fixture({
      commitFailures: [repositoryRejected("SigningUnavailable", "")],
      otherPaths: ["src/other.ts"],
    });
    const failure = page.getByRole("dialog", { name: "Couldn't commit" });
    const commit = page.getByRole("button", {
      name: "Commit all 2 files",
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
      name: "Commit 1 file",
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
      await page
        .getByRole("button", { name: "Commit 1 file and push" })
        .click();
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
    await page.getByRole("button", { name: "Commit 1 file and push" }).click();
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
      await page
        .getByRole("button", { name: "Commit 1 file", exact: true })
        .click();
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
    await page.getByRole("button", { name: "Commit 1 file and push" }).click();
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

  it("says that amending changes a pushed commit", async () => {
    await fixture({ head: commitId });
    const amend = page.getByRole("checkbox", { name: "Amend" });
    const note = page.getByText("Already pushed, needs a force push");
    await expect.element(amend).toBeEnabled();
    await expect.element(note).not.toBeInTheDocument();
    await amend.click();
    await expect.element(note).toBeVisible();
  });

  it("says that the commit is saved when its push fails", async () => {
    await fixture({ remoteMoved: true });
    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit 1 file and push" }).click();
    await expect
      .element(page.getByText(/Commit dddddddd is saved on topic\./))
      .toBeVisible();
  });

  it("does not push when the commit fails", async () => {
    const f = await fixture({
      commitFailures: [changesFailed("Conflict", "The hook said no.")],
    });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit 1 file and push" }).click();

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
  commitGate = Promise.resolve(),
  messageGate = Promise.resolve(),
  writeGate = Promise.resolve(),
  remoteMoved = false,
  opened = true,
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
      return branchUpToDate;
    }),
    respond(RepositoryChangesApi.read, () => changes),
    respond(RepositoryChangesApi.diff, async (command) => {
      read(command);
      await diffGate;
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
      return { onUpstream: 0 };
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
            upstream: upstream(upstreamAfterCommit, { ahead: 1 }),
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

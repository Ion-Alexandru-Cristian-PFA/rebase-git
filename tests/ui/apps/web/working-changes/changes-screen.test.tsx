import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import type {
  RouteFailure,
  RouteInput,
} from "#contracts/environment-connection/environment-route.contract.ts";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  changesFailed,
  type MutateChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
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
  idleOperation,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  branchUpToDate,
  changeDiff,
  changedFile,
  fetchStatus,
  mainPath,
  remoteBranchUpdated,
  remoteSyncRefs,
  repositoryChanges,
  repositoryId,
  repositoryScope,
  upstream,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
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

  it("offers whole-file buttons when the diff is only a part of the file", async () => {
    const f = await fixture({
      diff: { kind: "partial", before: null, after: null, patch: firstHunk },
    });

    await page.getByRole("button", { name: "Stage file" }).click();

    await expect
      .poll(() => f.mutated)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          action: "stage",
          selection: { _tag: "Files", paths: [path] },
        }),
      );
  });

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
    expect(
      page.getByRole("button", { name: "Stash unstaged files" }).query(),
    ).toBeNull();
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
    await page.getByRole("button", { name: "Commit and push" }).click();

    await expect
      .poll(() => f.pushed)
      .toHaveBeenCalledWith({
        repositoryId,
        worktreePath: mainPath,
        branch: "topic",
        destination: { remote: "origin", branch: "main" },
        setUpstream: false,
        mode: { _tag: "FastForward" },
      });
    expect(f.committed).toHaveBeenCalledWith("note\n\nWhy it changed");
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
    const button = page.getByRole("button", { name: "Commit and push" });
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
      .element(page.getByRole("button", { name: "Commit 1 file" }))
      .toBeEnabled();
  });

  it("drops the failure of a commit once it succeeds", async () => {
    await fixture({
      commitFailures: [repositoryRejected("IdentityMissing", "")],
      otherPaths: ["src/other.ts"],
    });
    const failure = page.getByRole("dialog", { name: "Couldn't commit" });
    const commit = page.getByRole("button", { name: "Commit all 2 files" });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await commit.click();
    await expect
      .element(failure.getByRole("button", { name: "Open settings" }))
      .toBeVisible();
    await commit.click();

    await expect.element(failure).not.toBeInTheDocument();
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

async function fixture({
  commitFailures = [] as RouteFailure<typeof RepositoryChangesApi.commit>[],
  behind = 0,
  branchAfterCommit = "topic",
  upstreamAfterCommit = "origin/main",
  commitGate = Promise.resolve(),
  writeGate = Promise.resolve(),
  remoteMoved = false,
  opened = true,
  otherPaths = [] as readonly string[],
  head = "a".repeat(40) as string | null,
  diff = {} as Partial<ChangeDiff>,
  height = 700,
} = {}) {
  const mutated = vi.fn<(command: MutateChanges) => void>();
  const stashed = vi.fn<(command: SaveStash) => void>();
  const committed = vi.fn<(message: string) => void>();
  const pushed = vi.fn<(command: PushBranch) => void>();
  const pulled = vi.fn<(command: PullBranch) => void>();
  const fetched =
    vi.fn<(command: RouteInput<typeof RepositoryPullApi.fetch>) => void>();
  const changes = repositoryChanges({
    head,
    unstaged: [path, ...otherPaths].map((path) => changedFile(path)),
  });
  let refs = remoteSyncRefs("topic", { ahead: 0, behind });
  const requests = fakeRequests(
    idleOperation,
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
    respond(RepositoryChangesApi.diff, () =>
      changeDiff(path, {
        kind: "text",
        before,
        after,
        ...diff,
        patch: `--- a/${path}\n+++ b/${path}\n${diff.patch ?? firstHunk + lastHunk}`,
      }),
    ),
    respond(RepositoryChangesApi.mutate, async (command) => {
      mutated(command);
      await writeGate;
      return { changes, diff: null, discarded: null, taken: null };
    }),
    respond(RepositoryStashesApi.save, (command) => {
      stashed(command);
      return { oid: committedOid };
    }),
    respond(RepositoryChangesApi.commit, async (command) => {
      committed(command.message);
      await commitGate;
      const failure = commitFailures.shift();
      if (failure !== undefined) throw rejected(failure);
      const next = remoteSyncRefs(branchAfterCommit, { ahead: 1 });
      refs = {
        ...next,
        branches: next.branches.map((branch) => ({
          ...branch,
          target: committedOid,
          upstream: upstream(upstreamAfterCommit, { ahead: 1 }),
        })),
        worktrees: [
          {
            path: mainPath,
            main: true,
            head: { branch: branchAfterCommit, commit: committedOid },
          },
        ],
      };
      return { changes: repositoryChanges({ head: committedOid }), diff: null };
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
    <div style={{ height, width: 1100 }}>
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
      </RepositoryScopeProvider>
    </div>
  );
  const view = await render(screen(opened ? repositoryId : undefined), {
    environment: { requests },
  });
  return {
    mutated,
    stashed,
    committed,
    pushed,
    pulled,
    fetched,
    openRepository: (selected: string) => view.rerender(screen(selected)),
  };
}

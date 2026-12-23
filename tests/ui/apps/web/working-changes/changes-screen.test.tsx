import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import {
  changesFailed,
  type MutateChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import {
  type PushBranch,
  RepositoryPushApi,
} from "#contracts/repository-push/repository-push.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  idleOperation,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  fetchStatus,
  mainPath,
  remoteBranchUpdated,
  remoteSyncRefs,
  repositoryChanges,
  repositoryId,
  repositoryScope,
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

  it("does not push when another branch was checked out during the commit", async () => {
    const f = await fixture({ branchAfterCommit: "other" });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();

    await expect
      .element(page.getByText("Couldn't confirm the branch after the commit."))
      .toBeVisible();
    expect(f.pushed).not.toHaveBeenCalled();
  });

  it("still pushes when another repository is opened during the commit", async () => {
    const commit = Promise.withResolvers<void>();
    const f = await fixture({ commitGate: commit.promise });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();
    await expect.poll(() => f.committed).toHaveBeenCalled();
    await f.openRepository("other-repository");
    commit.resolve();

    await expect
      .poll(() => f.pushed)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          repositoryId,
          worktreePath: mainPath,
          branch: "topic",
        }),
      );
  });

  it("does not push when the commit fails", async () => {
    const f = await fixture({ commitFails: true });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();

    await expect.element(page.getByText("The hook said no.")).toBeVisible();
    expect(f.pushed).not.toHaveBeenCalled();
  });
});

async function fixture({
  commitFails = false,
  branchAfterCommit = "topic",
  commitGate = Promise.resolve(),
} = {}) {
  const mutated = vi.fn<(command: MutateChanges) => void>();
  const committed = vi.fn<(message: string) => void>();
  const pushed = vi.fn<(command: PushBranch) => void>();
  const changes = repositoryChanges({ unstaged: [changedFile(path)] });
  let refs = remoteSyncRefs("topic", { ahead: 0 });
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async (query) =>
      query.repositoryId === repositoryId ? refs : remoteSyncRefs("elsewhere"),
    ),
    respond(RepositoryPullApi.fetchStatus, async () => fetchStatus()),
    respond(RepositoryChangesApi.read, () => changes),
    respond(RepositoryChangesApi.diff, () =>
      changeDiff(path, {
        kind: "text",
        before,
        after,
        patch: `--- a/${path}\n+++ b/${path}\n${firstHunk}${lastHunk}`,
      }),
    ),
    respond(RepositoryChangesApi.mutate, (command) => {
      mutated(command);
      return { changes, diff: null, discarded: null };
    }),
    respond(RepositoryChangesApi.commit, async (command) => {
      committed(command.message);
      await commitGate;
      if (commitFails)
        throw rejected(changesFailed("Conflict", "The hook said no."));
      const next = remoteSyncRefs(branchAfterCommit, { ahead: 1 });
      refs = {
        ...next,
        branches: next.branches.map((branch) => ({
          ...branch,
          target: committedOid,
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
      return remoteBranchUpdated(command.destination);
    }),
  );
  const draftKey = crypto.randomUUID();
  const screen = (selected: string) => (
    <div style={{ height: 700, width: 1100 }}>
      <RepositoryScopeProvider
        scope={repositoryScope({ repositoryId: selected })}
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
  const view = await render(screen(repositoryId), {
    environment: { requests },
  });
  return {
    mutated,
    committed,
    pushed,
    openRepository: (selected: string) => view.rerender(screen(selected)),
  };
}

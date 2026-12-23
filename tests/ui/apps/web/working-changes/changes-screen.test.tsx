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

    await expect.poll(() => f.pushed).toHaveBeenCalledOnce();
    expect(f.committed).toHaveBeenCalledWith("note\n\nWhy it changed");
  });

  it("does not push when the commit fails", async () => {
    const f = await fixture({ commitFails: true });

    await page.getByRole("textbox", { name: "Commit subject" }).fill("note");
    await page.getByRole("button", { name: "Commit and push" }).click();

    await expect.element(page.getByText("The hook said no.")).toBeVisible();
    expect(f.pushed).not.toHaveBeenCalled();
  });
});

async function fixture({ commitFails = false } = {}) {
  const mutated = vi.fn<(command: MutateChanges) => void>();
  const committed = vi.fn<(message: string) => void>();
  const pushed = vi.fn<(command: PushBranch) => void>();
  const changes = repositoryChanges({ unstaged: [changedFile(path)] });
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () =>
      remoteSyncRefs("topic", { ahead: 1 }),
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
    respond(RepositoryChangesApi.commit, (command) => {
      committed(command.message);
      if (commitFails)
        throw rejected(changesFailed("Conflict", "The hook said no."));
      return { changes: repositoryChanges(), diff: null };
    }),
    respond(RepositoryPushApi.push, (command) => {
      pushed(command);
      return remoteBranchUpdated(command.destination);
    }),
  );
  await render(
    <div style={{ height: 700, width: 1100 }}>
      <RepositoryScopeProvider scope={repositoryScope()}>
        <WorkingChanges
          target={{
            repositoryId,
            worktreePath: mainPath,
            draftKey: crypto.randomUUID(),
            active: true,
          }}
          writable
        />
      </RepositoryScopeProvider>
    </div>,
    { environment: { requests } },
  );
  return { mutated, committed, pushed };
}

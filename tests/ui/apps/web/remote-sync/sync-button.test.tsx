import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import {
  type PushBranch,
  RepositoryPushApi,
} from "#contracts/repository-push/repository-push.contract.ts";
import {
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  branchUpToDate,
  commitId,
  fetchStatus,
  remoteBranchUpdated,
  remoteCommitId,
  remoteSyncRefs,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
import { RemoteSync } from "#web/features/remote-sync/remote-sync.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

beforeEach(() => saveNewUi(true));
afterEach(() => saveNewUi(false));

describe("sync button", () => {
  it.each([
    {
      state: "up to date",
      refs: remoteSyncRefs("topic", {}),
      name: "Fetch",
      runs: "fetch",
    },
    {
      state: "behind",
      refs: remoteSyncRefs("topic", { behind: 1 }),
      name: "Pull 1 commit from origin/main",
      runs: "pull",
    },
    {
      state: "ahead",
      refs: remoteSyncRefs("topic", { ahead: 2 }),
      name: "Push 2 commits to origin/main",
      runs: "push",
    },
    {
      state: "unpublished",
      refs: remoteSyncRefs("topic"),
      name: "Publish topic",
      runs: "push",
    },
    {
      state: "tracking a deleted remote branch",
      refs: remoteSyncRefs("topic", { gone: true }),
      name: "Publish topic to origin/main",
      runs: "push",
    },
  ])("offers $name when the branch is $state", async ({ refs, name, runs }) => {
    const ran = await fixture(refs);

    await page.getByRole("button", { name, exact: true }).click();

    await expect
      .poll(() => ran.mock.calls.map(([call]) => call))
      .toContain(runs);
  });

  it("asks what to do when the branch has diverged", async () => {
    const ran = await fixture(remoteSyncRefs("topic", { ahead: 3, behind: 2 }));

    await page
      .getByRole("button", {
        name: "Diverged from origin/main, 3 ahead and 2 behind",
      })
      .click();
    await expect
      .element(page.getByRole("menuitem", { name: "Push to origin/main" }))
      .toHaveAttribute("aria-disabled", "true");
    await page.getByRole("menuitem", { name: "Force push…" }).click();
    await page
      .getByRole("alertdialog", { name: "Force push to origin/main?" })
      .getByRole("button", { name: "Force push" })
      .click();

    await expect
      .poll(() => ran)
      .toHaveBeenCalledWith(
        "push",
        expect.objectContaining({
          mode: {
            _tag: "ForceWithLease",
            sourceOid: commitId,
            expectedOid: remoteCommitId,
          },
        }),
      );
  });

  it("says the server is unreachable instead of offering a step", async () => {
    await fixture(remoteSyncRefs("topic", { ahead: 1 }), false);

    await expect
      .element(page.getByRole("button", { name: "You're offline" }))
      .toBeDisabled();
  });
});

async function fixture(refs: RepositoryRefs, connected = true) {
  const ran = vi.fn<(step: string, command?: PushBranch) => void>();
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () => refs),
    respond(RepositoryPullApi.fetchStatus, async () => fetchStatus()),
    respond(RepositoryPullApi.fetch, async () => {
      ran("fetch");
      return fetchStatus();
    }),
    respond(RepositoryPullApi.pull, async () => {
      ran("pull");
      return branchUpToDate;
    }),
    respond(RepositoryPushApi.verify, async () => remoteCommitId),
    respond(RepositoryPushApi.push, async (command) => {
      ran("push", command);
      return remoteBranchUpdated(command.destination);
    }),
  );
  await render(
    <RepositoryScopeProvider scope={repositoryScope({ connected })}>
      <RemoteSync>{(actions) => actions}</RemoteSync>
    </RepositoryScopeProvider>,
    { environment: { requests } },
  );
  return ran;
}

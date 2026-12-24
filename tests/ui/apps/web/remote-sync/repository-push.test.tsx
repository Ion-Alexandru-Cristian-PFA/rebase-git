import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import {
  type PushBranch,
  type PushRejected,
  type RemoteOnlyCommits,
  RepositoryPushApi,
} from "#contracts/repository-push/repository-push.contract.ts";
import {
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  idleOperation,
  rejected,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  branchUpToDate,
  commitId,
  fetchStatus,
  remoteBranchUpdated,
  remoteCommitId,
  remoteSyncRefs,
  repositoryId,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import { RemoteSync } from "#web/features/remote-sync/remote-sync.tsx";
import type { RequestOptions } from "#web/platform/query/environment-context.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const divergedRefs = remoteSyncRefs("feature/444-push", {
  ahead: 3,
  behind: 2,
});
const scope = { repositoryId, worktreePath: "/repo" };
const remoteAhead: PushRejected = {
  _tag: "PushRejected",
  reason: "NonFastForward",
  detail: "Updates were rejected because the remote contains work.",
};

const removedCommits: RemoteOnlyCommits = {
  commits: [
    { oid: remoteCommitId, subject: "Teammate fix", author: "Robin Vale" },
  ],
  leftByBranch: false,
};

async function reviewForcePush() {
  const diverged = page.getByRole("button", {
    name: /Diverged.*3 ahead.*2 behind/,
  });
  await expect.element(diverged).toMatchTextContent("Diverged");
  await diverged.click();
  await page.getByRole("menuitem", { name: "Force push…" }).click();
  return page.getByRole("alertdialog", {
    name: "Force push feature/444-push to origin/main?",
  });
}

function pendingPush(aborted: () => void = () => {}) {
  return (_command: PushBranch, { signal }: RequestOptions) =>
    new Promise<never>((_resolve, reject) => {
      signal?.addEventListener("abort", () => {
        aborted();
        reject(signal.reason);
      });
    });
}

async function fixture(
  refs: RepositoryRefs,
  respondTo: (
    command: PushBranch,
    options: RequestOptions,
  ) => Promise<PushRejected | null> = async () => null,
  verify: () => Promise<string | null> = async () => remoteCommitId,
  removal: () => Promise<RemoteOnlyCommits> = async () => removedCommits,
) {
  const pushed = vi.fn<(command: PushBranch) => void>();
  const pulled = vi.fn<(branch: string) => void>();
  const fetched = vi.fn<(branch: string) => void>();
  let current = refs;
  const { queryClient, publish } = testChanges();
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () => current),
    respond(RepositoryPullApi.fetchStatus, async () => fetchStatus()),
    respond(RepositoryPullApi.fetch, async ({ branch }) => {
      fetched(branch);
      return fetchStatus();
    }),
    respond(RepositoryPullApi.pull, async (command) => {
      pulled(command.branch);
      return branchUpToDate;
    }),
    respond(RepositoryPushApi.verify, verify),
    respond(RepositoryPushApi.remoteOnly, removal),
    respond(RepositoryPushApi.push, async (command, options) => {
      pushed(command);
      const failure = await respondTo(command, options);
      if (failure !== null) throw rejected(failure);
      return remoteBranchUpdated(command.destination);
    }),
  );
  const tree = (worktreePath: string, toolbar = true) => (
    <RepositoryScopeProvider
      scope={repositoryScope({ ...scope, worktreePath })}
    >
      <RemoteSync>{(actions) => (toolbar ? actions : null)}</RemoteSync>
      <ShownBranch />
    </RepositoryScopeProvider>
  );
  const view = await render(tree(scope.worktreePath), {
    environment: { requests },
    queryClient,
    notifications: { currentRepositoryId: scope.repositoryId },
  });
  return {
    pushed,
    moveHead: (branch: string, commit: string) => {
      current = {
        ...current,
        branches: [{ name: branch, target: commit }, ...current.branches],
        worktrees: current.worktrees.map((worktree) => ({
          ...worktree,
          head: { branch, commit },
        })),
      };
      publish([repositoryId], "Refs");
    },
    shownBranch: () => page.getByTestId("branch").element().textContent,
    pulled,
    fetched,
    closeToolbar: () => view.rerender(tree(scope.worktreePath, false)),
    leaveProject: () => view.rerender(null),
    switchWorktree: (worktreePath: string) => view.rerender(tree(worktreePath)),
  };
}

function ShownBranch() {
  return <p data-testid="branch">{useActiveHead()?.branch}</p>;
}

describe("repository push", () => {
  it("pushes a branch without an upstream to origin and tracks it", async () => {
    const f = await fixture(remoteSyncRefs("spike", undefined, ["origin"]));

    await page.getByRole("button", { name: "Publish to origin/spike" }).click();

    await expect
      .element(
        page.getByText("Published spike to origin/spike", { exact: true }),
      )
      .toBeVisible();
    expect(f.pushed).toHaveBeenCalledWith({
      ...scope,
      branch: "spike",
      destination: { remote: "origin", branch: "spike" },
      setUpstream: true,
      mode: { _tag: "FastForward", sourceOid: commitId },
    });
  });

  it("asks which remote to publish to when there are several", async () => {
    const f = await fixture(remoteSyncRefs("spike"));

    await page.getByRole("button", { name: "Publish spike" }).click();
    await page.getByRole("menuitem", { name: "Publish to fork/spike" }).click();

    await expect
      .poll(() => f.pushed)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          destination: { remote: "fork", branch: "spike" },
        }),
      );
  });

  it("asks before replacing a diverged branch and reports a moved remote without retrying", async () => {
    const f = await fixture(divergedRefs, async () => ({
      _tag: "PushRejected",
      reason: "LeaseRejected",
      detail: "The remote branch moved after you reviewed it.",
    }));

    const confirmation = await reviewForcePush();
    await expect
      .element(confirmation)
      .toMatchTextContent(
        /2 commits will be removed.*Teammate fix.*and 1 more/,
      );
    await expect
      .element(confirmation.getByRole("button", { name: "Cancel" }))
      .toHaveFocus();
    expect(f.pushed).not.toHaveBeenCalled();
    await confirmation.getByRole("button", { name: "Force push" }).click();

    await expect
      .element(
        page.getByText(
          "The remote branch of feature/444-push moved since your last fetch.",
        ),
      )
      .toBeVisible();
    expect(f.pushed).toHaveBeenCalledOnce();
    expect(f.pushed).toHaveBeenCalledWith(
      expect.objectContaining({
        destination: { remote: "origin", branch: "main" },
        mode: {
          _tag: "ForceWithLease",
          sourceOid: commitId,
          expectedOid: remoteCommitId,
        },
      }),
    );
  });

  it("force pushes only once the commits it removes are listed", async () => {
    let listed = false;
    const removal = async () => {
      if (listed) return removedCommits;
      throw rejected({
        _tag: "RepositoryRejected",
        reason: "GitFailed",
        detail: "fatal: bad object",
      });
    };
    await fixture(divergedRefs, undefined, undefined, removal);

    const confirmation = await reviewForcePush();
    const confirm = confirmation.getByRole("button", { name: "Force push" });
    await expect
      .element(confirmation.getByRole("alert"))
      .toMatchTextContent("Couldn't list them.");
    await expect.element(confirm).toBeDisabled();
    listed = true;
    await confirmation.getByRole("button", { name: "Retry" }).click();

    await expect
      .element(confirmation)
      .toMatchTextContent(/Teammate fix.*and 1 more/);
    await expect.element(confirm).toBeEnabled();
  });

  it.each([
    ["branch", "main", commitId],
    ["tip", "feature/444-push", "d".repeat(40)],
  ])(
    "drops the force push question when the checked-out %s changes",
    async (_, branch, commit) => {
      const f = await fixture(divergedRefs);
      const confirmation = await reviewForcePush();
      await expect.element(confirmation).toBeVisible();

      f.moveHead(branch, commit);

      await expect.element(confirmation).not.toBeInTheDocument();
      expect(f.pushed).not.toHaveBeenCalled();
    },
  );

  it("fetches after the remote moved and offers a Pull that settles the failure", async () => {
    const f = await fixture(
      remoteSyncRefs("feature/444-push", { ahead: 1 }),
      async () => ({
        _tag: "PushRejected",
        reason: "NonFastForward",
        detail: "Updates were rejected because the remote contains work.",
      }),
    );

    await page
      .getByRole("button", {
        name: "Push 1 commits to origin/main",
      })
      .click();
    const failure = page.getByRole("dialog", { name: "Couldn't push" });
    await expect
      .element(failure)
      .toMatchTextContent(
        "The remote has commits feature/444-push doesn't have.",
      );
    await expect
      .element(failure.getByRole("button", { name: "Pull" }))
      .toBeVisible();
    await expect.poll(() => f.fetched).toHaveBeenCalledWith("feature/444-push");
    await page
      .getByRole("button", { name: "Pull", exact: true })
      .first()
      .click();

    await expect.poll(() => f.pulled).toHaveBeenCalledWith("feature/444-push");
    await expect.element(failure).not.toBeInTheDocument();
  });

  it.each(["while the project is shown", "while another project is shown"])(
    "withdraws the offer to Pull when another branch is checked out %s",
    async (when) => {
      const f = await fixture(
        remoteSyncRefs("feature/444-push", { ahead: 1 }),
        async () => remoteAhead,
      );
      await page
        .getByRole("button", { name: "Push 1 commits to origin/main" })
        .click();
      const failure = page.getByRole("dialog", { name: "Couldn't push" });
      const offer = failure.getByRole("button", { name: "Pull" });
      await expect.element(offer).toBeVisible();

      if (when === "while another project is shown") await f.leaveProject();
      f.moveHead("main", commitId);
      await f.switchWorktree(scope.worktreePath);

      await expect.element(offer).not.toBeInTheDocument();
      await expect.element(failure).toBeVisible();
    },
  );

  it("still reports a push rejected after another branch was checked out", async () => {
    const answered = Promise.withResolvers<PushRejected>();
    const f = await fixture(
      remoteSyncRefs("feature/444-push", { ahead: 1 }),
      () => answered.promise,
    );
    await page
      .getByRole("button", { name: "Push 1 commits to origin/main" })
      .click();
    await expect.poll(() => f.pushed).toHaveBeenCalledOnce();
    f.moveHead("spike", commitId);
    await expect.poll(() => f.shownBranch()).toBe("spike");
    answered.resolve(remoteAhead);

    const failure = page.getByRole("dialog", { name: "Couldn't push" });
    await expect
      .element(failure)
      .toMatchTextContent(
        "The remote has commits feature/444-push doesn't have.",
      );
    await expect
      .element(failure.getByRole("button", { name: "Pull" }))
      .not.toBeInTheDocument();
  });

  it("offers no Pull when a branch without an upstream is rejected", async () => {
    await fixture(remoteSyncRefs("spike", undefined, ["origin"]), async () => ({
      _tag: "PushRejected",
      reason: "NonFastForward",
      detail: "Updates were rejected because the remote contains work.",
    }));

    await page.getByRole("button", { name: "Publish to origin/spike" }).click();

    await expect
      .element(page.getByText("The remote has commits spike doesn't have."))
      .toBeVisible();
    await expect
      .element(
        page
          .getByRole("dialog", { name: "Couldn't push" })
          .getByRole("button", { name: "Pull" }),
      )
      .not.toBeInTheDocument();
  });

  it("pushes while the browser reports that it is offline", async () => {
    const f = await fixture(remoteSyncRefs("spike", undefined, ["origin"]));
    window.dispatchEvent(new Event("offline"));
    try {
      await page
        .getByRole("button", { name: "Publish to origin/spike" })
        .click();

      await expect.poll(() => f.pushed.mock.calls.length).toBe(1);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("checks an uncertain push again without resending the commit", async () => {
    const verify = vi
      .fn<() => Promise<string | null>>()
      .mockRejectedValueOnce(unanswered)
      .mockResolvedValue(commitId);
    const f = await fixture(
      remoteSyncRefs("spike", undefined, ["origin"]),
      pendingPush(),
      verify,
    );

    await page.getByRole("button", { name: "Publish to origin/spike" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();

    await page
      .getByRole("dialog", { name: "Couldn't verify origin/spike" })
      .getByRole("button", { name: "Verify" })
      .click();
    await expect
      .element(
        page.getByText(
          "Published spike to origin/spike before it was cancelled",
        ),
      )
      .toBeVisible();
    expect(verify).toHaveBeenCalledTimes(2);
    expect(f.pushed).toHaveBeenCalledOnce();
  });

  it("keeps a running force push in its card across worktree changes and stops it from there", async () => {
    const aborted = vi.fn();
    const f = await fixture(divergedRefs, pendingPush(aborted));
    const confirmation = await reviewForcePush();
    const progress = confirmation.getByRole("button", {
      name: "Force pushing",
    });

    await expect.element(confirmation).toBeVisible();
    await f.switchWorktree("/other");
    await expect.element(confirmation).not.toBeInTheDocument();

    await f.switchWorktree("/repo");
    await reviewForcePush();
    await confirmation.getByRole("button", { name: "Force push" }).click();
    await expect.element(progress).toBeVisible();
    await f.switchWorktree("/other");

    await expect.element(progress).toBeVisible();
    expect(aborted).not.toHaveBeenCalled();

    await confirmation.getByRole("button", { name: "Cancel" }).click();
    await expect.element(confirmation).not.toBeInTheDocument();
    expect(aborted).toHaveBeenCalledOnce();
    await expect
      .element(page.getByText("Push cancelled, origin/main is unchanged"))
      .toBeVisible();
  });

  it("keeps a running push when the graph toolbar closes", async () => {
    const aborted = vi.fn();
    const f = await fixture(
      remoteSyncRefs("spike", undefined, ["origin"]),
      pendingPush(aborted),
    );
    const pushButton = page.getByRole("button", {
      name: "Publish to origin/spike",
    });
    const progress = page.getByRole("dialog", { name: "Pushing" });

    await pushButton.click();
    await expect.element(progress).toBeVisible();
    await f.closeToolbar();

    await expect.element(pushButton).not.toBeInTheDocument();
    await expect.element(progress).toBeVisible();
    expect(aborted).not.toHaveBeenCalled();
  });
});

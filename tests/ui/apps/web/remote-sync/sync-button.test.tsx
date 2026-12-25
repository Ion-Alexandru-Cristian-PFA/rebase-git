import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type FetchFailed,
  type PullBranch,
  type PullStrategy,
  PullStrategyApi,
  RepositoryPullApi,
} from "#contracts/repository-pull/repository-pull.contract.ts";
import {
  type PushBranch,
  type RemoteBranchUpdated,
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
import { reconnecting, render } from "#tests-support/render.tsx";
import { availableCommands } from "#web/features/commands/commands.ts";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
import { RemoteSync } from "#web/features/remote-sync/remote-sync.tsx";
import type { RequestOptions } from "#web/platform/query/environment-context.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const syncKeys = navigator.platform.startsWith("Mac")
  ? "{Meta>}{Shift>}S{/Shift}{/Meta}"
  : "{Control>}{Shift>}S{/Shift}{/Control}";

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
      state: "new",
      refs: remoteSyncRefs("topic", undefined, ["fork"]),
      name: "Push to fork/topic",
      runs: "push",
    },
  ])("offers $name when the branch is $state", async ({ refs, name, runs }) => {
    const ran = await fixture(refs);

    await page.getByRole("button", { name, exact: true }).click();

    await expect
      .poll(() => ran.mock.calls.map(([call]) => call))
      .toContain(runs);
  });

  it("pushes a new branch to origin and offers the other remotes in the menu", async () => {
    const ran = await fixture(remoteSyncRefs("topic"));
    const pushedTo = (remote: string) =>
      expect
        .poll(() => ran)
        .toHaveBeenLastCalledWith(
          "push",
          expect.objectContaining({
            destination: { remote, branch: "topic" },
            setUpstream: true,
          }),
        );

    await page.getByRole("button", { name: "Push to origin/topic" }).click();
    await pushedTo("origin");
    await page.getByRole("button", { name: "More sync actions" }).click();
    await page.getByRole("menuitem", { name: "Push to fork/topic" }).click();

    await pushedTo("fork");
  });

  it("asks before pushing a branch again whose remote branch was deleted", async () => {
    const ran = await fixture(remoteSyncRefs("topic", { gone: true }));

    await page
      .getByRole("button", { name: "Remote branch of topic deleted" })
      .click();
    await expect
      .element(page.getByRole("menuitem", { name: "Push to origin/main" }))
      .toBeVisible();

    expect(ran).not.toHaveBeenCalled();
  });

  it("offers Force push first when the branch dropped the commits it is behind", async () => {
    await fixture(remoteSyncRefs("topic", { behind: 1 }), { rewritten: true });

    await page.getByRole("button", { name: "1 behind origin/main" }).click();

    await expect
      .poll(() =>
        page
          .getByRole("menuitem")
          .elements()
          .map(({ textContent }) => textContent),
      )
      .toEqual(["Fetch", "Force push…", "Pull from origin/main"]);
  });

  it("offers no one-click pull while the branch could not be compared", async () => {
    const ran = await fixture(remoteSyncRefs("topic", { behind: 1 }), {
      compare: async () => {
        throw new Error("Unreachable");
      },
    });

    await page.getByRole("button", { name: "1 behind origin/main" }).click();

    await expect
      .element(page.getByRole("menuitem", { name: "Pull from origin/main" }))
      .toBeVisible();
    expect(ran).not.toHaveBeenCalledWith("pull", expect.anything());
  });

  it("names Force push and both ways to pull as commands when the branch was rewritten", async () => {
    const ran = await fixture(
      remoteSyncRefs("topic", { ahead: 1, behind: 1 }),
      {
        rewritten: true,
        strategy: "rebase",
      },
    );
    const commands = () =>
      new Map(availableCommands().map((command) => [command.label, command]));

    await expect.poll(() => commands().get("Push")?.reason).toBe("Pull first");
    expect(commands().get("Force push…")?.enabled).toBe(true);
    expect(commands().has("Pull…")).toBe(false);
    commands().get("Pull and rebase")?.run();

    await expect
      .poll(() => ran)
      .toHaveBeenCalledWith(
        "pull",
        expect.objectContaining({ strategy: { kind: "rebase" } }),
      );
  });

  it("names both ways to pull as commands when the branch diverged", async () => {
    const ran = await fixture(
      remoteSyncRefs("topic", { ahead: 1, behind: 1 }),
      { strategy: "ask" },
    );
    const pull = () =>
      availableCommands().find(({ label }) => label === "Pull and merge");

    await expect.poll(() => pull()?.enabled).toBe(true);
    pull()?.run();

    await expect
      .poll(() => ran)
      .toHaveBeenCalledWith("pull", expect.anything());
  });

  it("shows a push in the button, where it can be cancelled", async () => {
    await fixture(remoteSyncRefs("topic", { ahead: 1 }), {
      push: (_command, { signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        }),
    });
    const push = page.getByRole("button", { name: /^Push 1 commit/ });

    await push.click();
    await expect
      .element(page.getByRole("button", { name: "Pushing" }))
      .toBeVisible();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Cancel push" }).click();

    await expect
      .element(page.getByText("Push cancelled, origin/main is unchanged"))
      .toBeVisible();
    await expect.element(push).toBeVisible();
  });

  it("says a fetch found nothing new and when it ran", async () => {
    await fixture(remoteSyncRefs("topic", {}), { fetchedAt: Date.now() });
    await page.getByRole("button", { name: "Fetch", exact: true }).click();

    await expect
      .element(page.getByRole("button", { name: "Up to date" }))
      .toBeVisible();
    await page.getByRole("button", { name: "More sync actions" }).click();
    await expect
      .element(page.getByRole("menuitem", { name: "Fetch" }))
      .toMatchTextContent(/Up to date$/);
  });

  it("offers no Push before the first commit", async () => {
    const unborn = remoteSyncRefs("main");
    await fixture({
      ...unborn,
      branches: [],
      remoteBranches: [],
      worktrees: unborn.worktrees.map((worktree) => ({
        ...worktree,
        head: { branch: "main", commit: "0".repeat(40) },
      })),
    });

    await page.getByRole("button", { name: "More sync actions" }).click();

    await expect
      .element(page.getByRole("menuitem", { name: "Fetch" }))
      .toBeVisible();
    await expect.element(page.getByText(/^Push/)).not.toBeInTheDocument();
  });

  it("adds a remote and then offers to push to it", async () => {
    const published: RepositoryRefs = {
      ...remoteSyncRefs("topic"),
      remoteProviders: [{ remote: "origin", provider: "git" }],
    };
    let refs: RepositoryRefs = { ...published, remoteProviders: [] };
    const urls: string[] = [];
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RemoteSync>{(actions) => actions}</RemoteSync>
      </RepositoryScopeProvider>,
      {
        environment: {
          requests: fakeRequests(
            idleOperation,
            respond(RepositoryRefsApi.read, async () => refs),
            respond(RepositoryPullApi.fetchStatus, async () => fetchStatus()),
            respond(RepositoryPushApi.addRemote, async ({ url }) => {
              urls.push(url);
              if (url.endsWith("wrong.git"))
                throw rejected({
                  _tag: "PushRejected",
                  reason: "RemoteMissing",
                  detail: "",
                });
              refs = published;
            }),
          ),
        },
      },
    );
    await page.getByRole("button", { name: "Add remote" }).click();
    const url = page.getByRole("textbox", { name: "Repository URL" });
    await expect.element(url).toHaveFocus();

    await userEvent.keyboard("git@example.com:acme/wrong.git{Enter}");
    await expect
      .element(page.getByText("The remote doesn't exist."))
      .toBeVisible();
    await url.fill("git@example.com:acme/api.git");
    await userEvent.keyboard("{Enter}");

    await expect
      .element(page.getByRole("button", { name: "Push to origin/topic" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "More sync actions" }))
      .toHaveFocus();
    expect(urls).toEqual([
      "git@example.com:acme/wrong.git",
      "git@example.com:acme/api.git",
    ]);
  });

  it("asks what to do when the branch has diverged", async () => {
    const ran = await fixture(remoteSyncRefs("topic", { ahead: 3, behind: 2 }));

    await page
      .getByRole("button", {
        name: "Diverged from origin/main, 3 ahead and 2 behind",
      })
      .click();
    await expect
      .element(page.getByRole("menuitem", { name: "Pull and rebase" }))
      .toBeVisible();
    await page.getByRole("menuitem", { name: "Force push…" }).click();
    await page
      .getByRole("alertdialog", { name: "Force push topic to origin/main?" })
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

  it("keeps the chosen way to pull whatever commit the remote is at", async () => {
    const ran = await fixture(
      remoteSyncRefs("topic", { ahead: 3, behind: 2 }),
      { strategy: "merge" },
    );

    await page.getByRole("button", { name: "More sync actions" }).click();
    await page.getByRole("menuitem", { name: "Pull and rebase" }).click();

    await expect
      .poll(() => ran)
      .toHaveBeenCalledWith(
        "pull",
        expect.objectContaining({ strategy: { kind: "rebase" } }),
      );
  });

  it("pulls a diverged branch the way that was saved without asking", async () => {
    const ran = await fixture(
      remoteSyncRefs("topic", { ahead: 3, behind: 2 }),
      {
        strategy: "rebase",
      },
    );

    await page
      .getByRole("button", {
        name: "Pull 2 commits from origin/main and rebase",
        exact: true,
      })
      .click();

    await expect
      .poll(() => ran)
      .toHaveBeenCalledWith("pull", expect.anything());
  });

  it.each([
    {
      refs: remoteSyncRefs("topic", { ahead: 1 }),
      name: "Push 1 commit to origin/main, last fetch failed",
      menu: "More sync actions",
    },
    {
      refs: remoteSyncRefs("topic", { ahead: 1, behind: 1 }),
      name: "Diverged from origin/main, 1 ahead and 1 behind, last fetch failed",
      menu: "Diverged",
    },
  ])("marks $name and offers to try again", async ({ refs, name, menu }) => {
    await fixture(refs, {
      failure: { _tag: "FetchFailed", reason: "Failed", detail: "" },
    });

    await expect
      .element(page.getByRole("button", { name, exact: true }))
      .toBeVisible();
    await page.getByRole("button", { name: menu }).click();
    await expect
      .element(page.getByRole("menuitem", { name: "Retry fetch" }))
      .toBeVisible();
  });

  it("keeps the keyboard on the button while it works", async () => {
    const ran = await fixture(remoteSyncRefs("topic", {}));
    const button = page.getByRole("button", { name: "Fetch", exact: true });
    await expect.element(button).toBeEnabled();
    button.element().focus();

    await userEvent.keyboard("{Enter}");

    await expect.poll(() => ran).toHaveBeenCalledWith("fetch");
    await expect.element(button).toHaveAttribute("aria-disabled", "false");
    await expect.element(button).toHaveFocus();
  });

  it("runs its step with the keyboard", async () => {
    const ran = await fixture(remoteSyncRefs("topic", { ahead: 2 }));
    await expect
      .element(page.getByRole("button", { name: /^Push 2 commits/ }))
      .toBeEnabled();

    await userEvent.keyboard(syncKeys);

    await expect
      .poll(() => ran)
      .toHaveBeenCalledWith("push", expect.anything());
  });

  it("asks what to do with the keyboard when the branch has diverged", async () => {
    const ran = await fixture(remoteSyncRefs("topic", { ahead: 3, behind: 2 }));
    await expect
      .element(page.getByRole("button", { name: /^Diverged/ }))
      .toBeEnabled();

    await userEvent.keyboard(syncKeys);

    await expect
      .element(page.getByRole("menuitem", { name: "Force push…" }))
      .toBeVisible();
    expect(ran).not.toHaveBeenCalled();
  });

  it("says the server is unreachable instead of offering a step", async () => {
    await fixture(remoteSyncRefs("topic", { ahead: 1 }), { connected: false });

    await expect
      .element(page.getByRole("button", { name: "Reconnecting" }))
      .toBeDisabled();
  });
});

async function fixture(
  refs: RepositoryRefs,
  {
    connected = true,
    failure,
    fetchedAt,
    rewritten = false,
    compare = async () => ({ commits: [], leftByBranch: rewritten }),
    strategy = "ask",
    push = async (command) => remoteBranchUpdated(command.destination),
  }: {
    readonly connected?: boolean;
    readonly failure?: FetchFailed;
    readonly fetchedAt?: number;
    readonly rewritten?: boolean;
    readonly compare?: () => Promise<RemoteOnlyCommits>;
    readonly strategy?: PullStrategy;
    readonly push?: (
      command: PushBranch,
      options: RequestOptions,
    ) => Promise<RemoteBranchUpdated>;
  } = {},
) {
  const ran =
    vi.fn<(step: string, command?: PushBranch | PullBranch) => void>();
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () => refs),
    respond(RepositoryPullApi.fetchStatus, async () =>
      fetchStatus({
        ...(failure && { failure }),
        ...(fetchedAt === undefined ? {} : { fetchedAt }),
      }),
    ),
    respond(PullStrategyApi.readRepository, async () => ({
      repository: null,
      server: strategy,
    })),
    respond(RepositoryPullApi.fetch, async () => {
      ran("fetch");
      return fetchStatus();
    }),
    respond(RepositoryPullApi.pull, async (command) => {
      ran("pull", command);
      return branchUpToDate;
    }),
    respond(RepositoryPushApi.verify, async () => remoteCommitId),
    respond(RepositoryPushApi.push, async (command, options) => {
      ran("push", command);
      return push(command, options);
    }),
    respond(RepositoryPushApi.remoteOnly, compare),
  );
  await render(
    <RepositoryScopeProvider scope={repositoryScope({ connected })}>
      <RemoteSync>{(actions) => actions}</RemoteSync>
    </RepositoryScopeProvider>,
    { environment: { ...(connected ? {} : reconnecting), requests } },
  );
  return ran;
}

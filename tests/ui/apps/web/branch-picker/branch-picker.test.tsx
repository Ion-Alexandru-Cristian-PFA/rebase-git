import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type CreateRepositoryBranch,
  RepositoryBranchesApi,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  type RepositoryCheckedOut,
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type FakeRoute,
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  branchScenarioRefs,
  commitId,
  conflictedRebase,
  mainPath,
  repositoryOperation,
  repositoryRefs,
  repositoryScope,
  topicPath,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { BranchPicker } from "#web/features/branch-picker/branch-picker.tsx";
import {
  refTargetName,
  revisionName,
} from "#web/features/refs/repository-refs.ts";
import { createEnvironmentQueryClient } from "#web/platform/query/environment-query.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

describe("branch picker", () => {
  it("creates a branch from the typed name only after a second Enter and checks it out", async () => {
    const f = await fixture();

    await f.search.fill("fix login page");
    const create = page.getByRole("option", {
      name: "Create fix-login-page from main",
    });
    await expect.element(create).toHaveAttribute("aria-selected", "false");
    await userEvent.keyboard("{Enter}");
    await expect.element(create).toHaveAttribute("aria-selected", "true");
    expect(f.created).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => f.created)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          name: "fix-login-page",
          startPoint: commitId,
        }),
      );
    await expect
      .poll(() => f.checkedOut)
      .toHaveBeenCalledWith("fix-login-page");
  });

  it("explains a name Git would refuse and creates nothing", async () => {
    const f = await fixture();

    await f.search.fill("fix..login");

    await expect.element(page.getByRole("status")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(f.search).toBeVisible();
    expect(f.created).not.toHaveBeenCalled();
  });

  it("opens the worktree of a branch that is checked out there", async () => {
    const f = await fixture();

    await f.search.fill("topic");
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => f.switched).toHaveBeenCalledWith(topicPath);
    await expect.element(f.search).not.toBeInTheDocument();
  });

  it.each(["stops", "is down after a reload"] as const)(
    "switches worktrees but checks nothing out when the server %s",
    async (server) => {
      const f = await fixture({
        refs: {
          ...branchScenarioRefs(),
          remoteBranches: [{ name: "release", remote: "origin" }],
        },
        server,
      });

      await expect
        .element(page.getByRole("option", { name: "origin/release" }))
        .toBeDisabled();
      await expect
        .element(page.getByText("Reconnect to switch branches."))
        .toBeVisible();
      await f.search.fill("release");
      await userEvent.keyboard("{Enter}");
      await expect.element(f.search).toBeVisible();
      await f.search.fill("topic");
      await userEvent.keyboard("{Enter}");

      await expect.poll(() => f.switched).toHaveBeenCalledWith(topicPath);
      expect(f.checkedOut).not.toHaveBeenCalled();
    },
  );

  it("offers a fork's branch when the local one follows another remote", async () => {
    const f = await fixture({
      refs: {
        ...branchScenarioRefs(),
        remoteBranches: [
          { name: "main", remote: "origin" },
          { name: "main", remote: "fork" },
        ],
      },
    });
    const options = page.getByRole("option");

    await f.search.fill("main");

    await expect.element(options.nth(1)).toMatchTextContent("fork/main");
    await expect
      .element(options.filter({ hasText: "origin/main" }))
      .not.toBeInTheDocument();
  });

  it("offers the local branch, not a new one, for the name of the remote branch it follows", async () => {
    const f = await fixture();

    await f.search.fill("origin/feature");

    await expect.element(page.getByRole("option")).toHaveTextContent("feature");
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => f.checkedOut)
      .toHaveBeenCalledWith("origin/feature");
    expect(f.created).not.toHaveBeenCalled();
  });

  it("asks for a first commit instead of offering a branch in an empty repository", async () => {
    const f = await fixture({
      refs: repositoryRefs({
        worktrees: [
          {
            head: { branch: "main", commit: "0".repeat(40) },
            main: true,
            path: mainPath,
          },
        ],
      }),
    });

    await f.search.fill("develop");

    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Make a first commit before creating a branch.");
    await expect.element(page.getByRole("option")).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect.element(f.search).toHaveValue("develop");
    expect(f.created).not.toHaveBeenCalled();
  });

  it("creates nothing it cannot check out during a merge but still opens another worktree", async () => {
    const f = await fixture({
      operation: respond(RepositoryOperationsApi.read, async () =>
        repositoryOperation({ kind: "merge", phase: "conflicts" }),
      ),
    });
    await expect
      .element(page.getByRole("status"))
      .toMatchTextContent("Merge in progress");

    await f.search.fill("hotfix");
    await expect
      .element(page.getByRole("option", { name: "Create hotfix from main" }))
      .toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await f.search.fill("feature");
    await expect
      .element(page.getByRole("option", { name: "feature", exact: true }))
      .toBeDisabled();
    await userEvent.keyboard("{Enter}");
    await f.search.fill("topic");
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => f.switched).toHaveBeenCalledWith(topicPath);
    expect(f.created).not.toHaveBeenCalled();
    expect(f.checkedOut).not.toHaveBeenCalled();
  });

  it("keeps naming the branch while it is being rebased", async () => {
    const refs = branchScenarioRefs();
    await fixture({
      refs: {
        ...refs,
        worktrees: refs.worktrees.map((worktree) =>
          worktree.main
            ? { ...worktree, head: { commit: commitId } }
            : worktree,
        ),
      },
      operation: respond(RepositoryOperationsApi.read, async () =>
        conflictedRebase({ branch: "main" }),
      ),
      shown: "Branch main, rebasing",
    });

    await expect
      .element(page.getByRole("option", { name: "main", exact: true }))
      .toHaveAttribute("aria-current", "true");
  });

  it("names the branch it is switching to and takes no other pick until it is there", async () => {
    const switching = Promise.withResolvers<void>();
    const f = await fixture({ switching: switching.promise });

    await f.search.fill("feature");
    await userEvent.keyboard("{Enter}");

    const trigger = page.getByRole("button", { name: "Switching to feature" });
    await expect.element(trigger).toMatchTextContent("feature");
    await expect.element(trigger).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(f.search).not.toBeInTheDocument();

    switching.resolve();
    await expect
      .element(page.getByRole("button", { name: /^Branch / }))
      .toHaveFocus();
    expect(f.checkedOut).toHaveBeenCalledTimes(1);
  });
});

async function fixture({
  refs = branchScenarioRefs(),
  operation = idleOperation,
  switching,
  server,
  shown = "Branch main",
}: {
  readonly refs?: RepositoryRefs;
  readonly operation?: FakeRoute;
  readonly switching?: Promise<void>;
  readonly server?: "stops" | "is down after a reload";
  readonly shown?: string;
} = {}) {
  const created = vi.fn<(command: CreateRepositoryBranch) => void>();
  const checkedOut = vi.fn<(branch: string) => void>();
  const switched = vi.fn<(path: string) => void>();
  const requests = fakeRequests(
    operation,
    respond(RepositoryRefsApi.read, async () => refs),
    respond(RepositoryBranchesApi.create, async (command) => {
      created(command);
      return { name: command.name, target: commitId };
    }),
    respond(
      RepositoryRefsApi.checkout,
      async ({ target }): Promise<RepositoryCheckedOut> => {
        checkedOut(
          target._tag === "Commit" ? target.oid : refTargetName(target),
        );
        await switching;
        return {
          head: { branch: revisionName(target), commit: commitId },
          stash: "none",
          worktreePath: mainPath,
        };
      },
    ),
  );
  const queryClient = createEnvironmentQueryClient();
  const environmentId = crypto.randomUUID();
  const renderPicker = (connected: boolean) =>
    render(
      <RepositoryScopeProvider
        scope={repositoryScope({ switchWorktree: switched, connected })}
      >
        <BranchPicker minWidth="16rem" repositoryName="rebase-test" />
      </RepositoryScopeProvider>,
      { queryClient, environment: { environmentId, requests, connected } },
    );
  const screen = await renderPicker(true);
  const trigger = page.getByRole("button", { name: shown });
  await expect.element(trigger).toBeEnabled();
  if (server !== undefined) {
    await screen.unmount();
    if (server === "is down after a reload")
      for (const query of queryClient.getQueryCache().getAll())
        queryClient.setQueryData(query.queryKey, query.state.data, {
          updatedAt: 0,
        });
    await renderPicker(false);
  }
  await trigger.click();
  const search = page.getByRole("combobox", {
    name: "Find or create a branch",
  });
  await expect.element(search).toHaveFocus();
  return { created, checkedOut, switched, search };
}

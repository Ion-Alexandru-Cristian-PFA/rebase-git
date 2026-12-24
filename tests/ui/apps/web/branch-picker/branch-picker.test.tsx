import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type CreateRepositoryBranch,
  RepositoryBranchesApi,
} from "#contracts/repository-refs/repository-branches.contract.ts";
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
  branchScenarioRefs,
  commitId,
  mainPath,
  repositoryScope,
  topicPath,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { BranchPicker } from "#web/features/branch-picker/branch-picker.tsx";
import { createEnvironmentQueryClient } from "#web/platform/query/environment-query.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

describe("branch picker", () => {
  it("creates a branch from the typed name and checks it out", async () => {
    const f = await fixture();

    await f.search.fill("fix login page");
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

  it("switches worktrees but checks nothing out while the server is offline", async () => {
    const f = await fixture([{ name: "release", remote: "origin" }], true);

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
  });

  it("offers a fork's branch when the local one follows another remote", async () => {
    const f = await fixture([
      { name: "main", remote: "origin" },
      { name: "main", remote: "fork" },
    ]);
    const options = page.getByRole("option");

    await f.search.fill("main");

    await expect.element(options.nth(1)).toMatchTextContent("fork/main");
    await expect
      .element(options.filter({ hasText: "origin/main" }))
      .not.toBeInTheDocument();
  });
});

async function fixture(
  remoteBranches: RepositoryRefs["remoteBranches"] = [],
  serverStops = false,
) {
  const created = vi.fn<(command: CreateRepositoryBranch) => void>();
  const checkedOut = vi.fn<(branch: string) => void>();
  const switched = vi.fn<(path: string) => void>();
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () => ({
      ...branchScenarioRefs(),
      remoteBranches,
    })),
    respond(RepositoryBranchesApi.create, async (command) => {
      created(command);
      return { name: command.name, target: commitId };
    }),
    respond(RepositoryRefsApi.checkout, ({ target }) => {
      checkedOut(target.name);
      return {
        head: { branch: target.name, commit: commitId },
        stash: "none" as const,
        worktreePath: mainPath,
      };
    }),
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
  const trigger = page.getByRole("button", { name: "Branch main" });
  await expect.element(trigger).toBeEnabled();
  if (serverStops) {
    await screen.unmount();
    await renderPicker(false);
  }
  await trigger.click();
  const search = page.getByRole("combobox", {
    name: "Find or create a branch",
  });
  await expect.element(search).toHaveFocus();
  return { created, checkedOut, switched, search };
}

import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type DeleteRepositoryBranches,
  RepositoryBranchesApi,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type CreateWorktree,
  NewBranchWorktreeApi,
  type RemoveWorktree,
  RepositoryWorktreesApi,
  SwitchToNewBranchApi,
  type WorktreeCreated,
  type WorktreeTarget,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { BranchesSidebarFixture } from "#tests-support/branches-sidebar-fixture.tsx";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  commitId,
  mainPath,
  remoteCommitId,
  repositoryId,
  repositoryRefs,
  repositoryScope,
  topicPath,
  upstream,
  worktree,
  worktreeReview,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const cleanPath = "/repo/.worktrees/clean";
const fixPath = "/repo/.worktrees/fix";

describe("worktrees in the branch menu", () => {
  it("deletes a branch with its worktree once every lost file was shown", async () => {
    const f = await renderBranches({ worktreePath: topicPath });

    await f.choose(/^topic/, /^Delete/);
    const dialog = page.getByRole("alertdialog", {
      name: "Delete topic and its worktree? Uncommitted changes will be lost.",
    });
    await expect.element(dialog.getByText(/notes.md/)).toBeVisible();
    expect(f.deleted).toEqual([]);
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect.element(dialog.getByText("1 ignored file")).toBeVisible();
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect
      .poll(() => f.deleted)
      .toMatchObject([
        {
          worktreePath: mainPath,
          branches: [{ local: { name: "topic", target: commitId } }],
        },
      ]);
    expect(f.removed.map(({ confirmation }) => confirmation)).toEqual([
      "a".repeat(64),
      "b".repeat(64),
    ]);
    expect(f.switched).toHaveBeenCalledWith(mainPath);
  });

  it("keeps the branch and the worktree when the user cancels", async () => {
    const f = await renderBranches();

    await f.choose(/^topic/, /^Delete/);
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await expect.element(dialog).not.toBeInTheDocument();
    expect(f.removed).toEqual([]);
    expect(f.deleted).toEqual([]);
  });

  it("asks about the remote branch before it touches the worktree", async () => {
    const f = await renderBranches();
    const chooseBoth = async () => {
      await f.choose(/^clean/, "Delete");
      await page.getByRole("menuitem", { name: "Both" }).click();
    };
    const dialog = page.getByRole("alertdialog");

    await chooseBoth();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(f.removed).toEqual([]);
    await chooseBoth();
    await dialog.getByRole("button", { name: /^Delete/ }).click();

    await expect
      .poll(() => f.deleted)
      .toMatchObject([
        {
          branches: [{ local: { name: "clean" }, remote: { name: "clean" } }],
        },
      ]);
    expect(f.removed).toMatchObject([{ target: cleanPath }]);
  });

  it("removes a worktree without anything to lose at once and a locked one only after unlocking", async () => {
    const f = await renderBranches();

    await f.choose(/^clean/, "Remove worktree");
    await expect
      .poll(() => f.removed)
      .toMatchObject([{ worktreePath: mainPath, target: cleanPath }]);
    await page
      .getByRole("treeitem", { name: /^fix/ })
      .click({ button: "right" });
    await expect
      .element(page.getByRole("menuitem", { name: /^Remove worktree/ }))
      .toMatchTextContent(/on the drive/);
    await page.getByRole("menuitem", { name: "Unlock worktree" }).click();

    await expect
      .poll(() => f.unlocked)
      .toEqual([{ repositoryId, worktreePath: mainPath, target: fixPath }]);
    expect(f.deleted).toEqual([]);
  });

  it("creates a worktree for a remote branch and switches to it", async () => {
    const f = await renderBranches();
    await page.getByRole("treeitem", { name: /^origin/ }).click();

    await f.choose(/^beta/, /^Create worktree/);
    await expect
      .element(page.getByRole("dialog", { name: "Create worktree for beta" }))
      .toBeVisible();
    await page.getByRole("button", { name: "Create worktree" }).click();

    await expect.poll(() => f.switched).toHaveBeenCalledWith("/trees/beta");
    expect(f.created).toEqual([
      {
        repositoryId,
        worktreePath: mainPath,
        start: {
          _tag: "NewBranch",
          name: "beta",
          startPoint: remoteCommitId,
          track: { name: "beta", remote: "origin" },
        },
      },
    ]);
  });

  it("stays on the current branch when the user or the project says so and offers to switch", async () => {
    const f = await renderBranches({ follow: false });

    await f.choose(/^free/, /^Create worktree/);
    await expect
      .element(page.getByRole("checkbox", { name: "Switch after creating" }))
      .not.toBeChecked();
    await page.getByRole("button", { name: "Create worktree" }).click();

    await expect
      .element(page.getByText("Worktree created for free"))
      .toBeVisible();
    expect(f.switched).not.toHaveBeenCalled();
    await page.getByRole("button", { name: "Switch" }).click();
    expect(f.switched).toHaveBeenCalledWith("/trees/free");
  });

  it("moves the open branch at once, follows it and says where the repository is", async () => {
    const f = await renderBranches({
      refs: {
        ...refs(),
        remoteDefaultBranches: [{ name: "trunk", remote: "origin" }],
      },
      created: { mainBranch: "trunk" },
      follow: false,
    });

    await f.choose(/^main/, "Create worktree");

    await expect.poll(() => f.switched).toHaveBeenCalledWith("/trees/main");
    await expect
      .element(page.getByText("Worktree created. repo is now on trunk."))
      .toBeVisible();
    expect(f.created.map(({ start }) => start)).toEqual([
      { _tag: "Branch", name: "main" },
    ]);
  });

  it("offers no worktree for the default branch or a branch that has one", async () => {
    await renderBranches();

    for (const branch of [/^main/, /^topic/]) {
      await page
        .getByRole("treeitem", { name: branch })
        .click({ button: "right" });
      await expect
        .element(page.getByRole("menuitem", { name: "Copy name" }))
        .toBeVisible();
      await expect
        .element(page.getByRole("menuitem", { name: /^Create worktree/ }))
        .not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
    }
  });

  it("creates a second worktree while the first is still being created", async () => {
    const first = Promise.withResolvers<void>();
    const f = await renderBranches({ follow: false, ready: first.promise });

    await f.choose(/^free/, /^Create worktree/);
    await page.getByRole("button", { name: "Create worktree" }).click();
    await expect
      .element(page.getByText("Creating worktree for free…"))
      .toBeVisible();
    refIntents.emit({ _tag: "DraftRef", kind: "branch", oid: commitId });
    await page.getByRole("checkbox", { name: "Create in worktree" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("spike");
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => f.created.map(({ start }) => start.name))
      .toEqual(["free", "spike"]);
    first.resolve();
  });

  it("creates a branch in a worktree when the project prefers it", async () => {
    const f = await renderBranches({ inWorktree: true });
    await expect
      .element(page.getByRole("treeitem", { name: /^topic/ }))
      .toBeVisible();

    refIntents.emit({ _tag: "DraftRef", kind: "branch", oid: commitId });
    await expect
      .element(page.getByRole("textbox", { name: "Name" }))
      .toHaveFocus();
    await expect
      .element(page.getByRole("checkbox", { name: "Create in worktree" }))
      .toBeChecked();
    await userEvent.keyboard("spike{Enter}");

    await expect.poll(() => f.switched).toHaveBeenCalledWith("/trees/spike");
    expect(f.created.map(({ start }) => start)).toEqual([
      { _tag: "NewBranch", name: "spike", startPoint: commitId },
    ]);
  });
});

async function renderBranches({
  worktreePath = mainPath,
  refs: shown = refs(),
  created: outcome = {},
  inWorktree = false,
  follow = true,
  ready,
}: {
  readonly worktreePath?: string;
  readonly refs?: RepositoryRefs;
  readonly created?: Partial<WorktreeCreated>;
  readonly inWorktree?: boolean;
  readonly follow?: boolean;
  readonly ready?: Promise<void>;
} = {}) {
  const switched = vi.fn<(path: string) => void>();
  const removed: RemoveWorktree[] = [];
  const unlocked: WorktreeTarget[] = [];
  const created: CreateWorktree[] = [];
  const deleted: DeleteRepositoryBranches[] = [];
  const requests = fakeRequests(
    respond(RepositoryRefsApi.read, async () => shown),
    respond(NewBranchWorktreeApi.readRepository, async () => ({
      repository: inWorktree,
      server: !inWorktree,
    })),
    respond(SwitchToNewBranchApi.readRepository, async () => ({
      repository: null,
      server: follow,
    })),
    respond(RepositoryWorktreesApi.remove, async (command) => {
      const dirty = command.target === topicPath;
      if (command.confirmation === undefined)
        throw rejected(worktreeReview(dirty ? ["notes.md"] : []));
      removed.push(command);
      if (dirty && removed.length === 1)
        throw rejected(worktreeReview(["notes.md"], "b".repeat(64), [".env"]));
      return {};
    }),
    respond(RepositoryWorktreesApi.unlock, async (command) => {
      unlocked.push(command);
      return {};
    }),
    respond(RepositoryWorktreesApi.create, async (command) => {
      created.push(command);
      await ready;
      return { ...outcome, worktreePath: `/trees/${command.start.name}` };
    }),
    respond(RepositoryBranchesApi.unmerged, async () => []),
    respond(RepositoryBranchesApi.delete, async (command) => {
      deleted.push(command);
      return { deleted: command.branches, settings: [], unmerged: [] };
    }),
  );
  await render(
    <RepositoryScopeProvider
      scope={repositoryScope({ switchWorktree: switched, worktreePath })}
    >
      <div style={{ height: 520, width: 320 }}>
        <BranchesSidebarFixture />
      </div>
    </RepositoryScopeProvider>,
    { environment: { requests } },
  );
  const choose = async (branch: RegExp, action: string | RegExp) => {
    await page
      .getByRole("treeitem", { name: branch })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: action }).click();
  };
  return { choose, created, deleted, removed, switched, unlocked };
}

function refs() {
  return repositoryRefs({
    branches: [
      { name: "main", target: commitId, worktreePath: mainPath },
      { name: "topic", target: commitId, worktreePath: topicPath },
      {
        name: "clean",
        target: commitId,
        upstream: upstream("origin/clean"),
        worktreePath: cleanPath,
      },
      { name: "fix", target: commitId, worktreePath: fixPath },
      { name: "free", target: commitId },
    ],
    remoteBranches: [
      { remote: "origin", name: "beta", target: remoteCommitId },
      { remote: "origin", name: "clean", target: commitId },
    ],
    worktrees: [
      worktree(mainPath, "main"),
      worktree(topicPath, "topic"),
      worktree(cleanPath, "clean"),
      { ...worktree(fixPath, "fix"), locked: "on the drive" },
    ],
  });
}

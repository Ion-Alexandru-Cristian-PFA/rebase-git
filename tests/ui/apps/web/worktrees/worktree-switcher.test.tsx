import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type CreateWorktree,
  type RemoveWorktree,
  RepositoryWorktreesApi,
  type WorktreeTarget,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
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
  worktree,
  worktreeChanges,
  worktreeReview,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
import { WorktreeSwitcher } from "#web/features/worktrees/worktree-switcher.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const fixPath = "/repo/.worktrees/fix";
const spikePath = "/repo/.worktrees/spike";
const cleanPath = "/repo/.worktrees/clean";

describe("worktree switcher", () => {
  it("does not remove on Delete and lets the user cancel removing a clean worktree", async () => {
    const { screen, removed } = await renderSwitcher();

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await userEvent.keyboard("{ArrowDown}{Delete}");
    await expect
      .element(screen.getByRole("listbox", { name: "Worktrees" }))
      .toHaveFocus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen.getByRole("menuitem", { name: "Remove…" }).click();
    const dialog = screen.getByRole("alertdialog", {
      name: "Remove worktree clean?",
    });
    await expect
      .element(dialog.getByRole("button", { name: "Remove" }))
      .toBeEnabled();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(removed).toEqual([]);
  });

  it("switches from the keyboard and removes, unlocks or prunes from the list", async () => {
    const { screen, switched, removed, unlocked } = await renderSwitcher();

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await userEvent.keyboard("{Enter}");
    expect(switched).toHaveBeenCalledWith(topicPath);

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: /^topic/ }).click({
      button: "right",
    });
    await screen.getByRole("menuitem", { name: "Remove…" }).click();
    const dialog = screen.getByRole("alertdialog", {
      name: "Remove worktree topic?",
    });
    await expect.element(dialog.getByText(/notes.md/)).toBeVisible();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect
      .element(dialog.getByRole("button", { name: "Cancel" }))
      .toHaveFocus();
    await expect.element(dialog.getByText("1 ignored file")).toBeVisible();
    await expect.element(dialog.getByText(".env")).toBeVisible();
    await userEvent.keyboard("{Tab}");
    await expect
      .element(dialog.getByRole("button", { name: "Remove" }))
      .toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect
      .element(dialog.getByRole("button", { name: "Cancel" }))
      .toHaveFocus();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await vi.waitFor(() =>
      expect(removed.map(({ confirmation }) => confirmation)).toEqual([
        "a".repeat(64),
        "b".repeat(64),
      ]),
    );
    await expect
      .element(screen.getByRole("button", { name: "Main worktree" }))
      .toHaveFocus();

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: /^fix/ }).click({
      button: "right",
    });
    await expect
      .element(screen.getByRole("menuitem", { name: /Remove…/ }))
      .toHaveAttribute("aria-disabled", "true");
    await screen.getByRole("menuitem", { name: "Unlock" }).click();
    await screen.getByRole("button", { name: "Prune spike" }).click();
    await vi.waitFor(() =>
      expect({ unlocked, removed: removed.at(-1) }).toEqual({
        unlocked: [{ repositoryId, worktreePath: mainPath, target: fixPath }],
        removed: {
          repositoryId,
          worktreePath: mainPath,
          target: spikePath,
          confirmation: "prune",
        },
      }),
    );
  });

  it("doesn't create a worktree when Enter follows a filter without matches", async () => {
    const { screen, switched, created } = await renderSwitcher(
      undefined,
      repositoryRefs({
        worktrees: [
          worktree(mainPath, "main"),
          ...Array.from({ length: 7 }, (_, index) =>
            worktree(`/trees/number-${index}`, `number-${index}`),
          ),
        ],
      }),
    );
    await screen.getByRole("button", { name: "Main worktree" }).click();
    const filter = screen.getByRole("combobox", { name: "Filter worktrees" });
    await filter.fill("nowhere");
    await expect
      .element(screen.getByText("No matching worktrees"))
      .toBeVisible();

    await userEvent.keyboard("{Enter}");

    await expect.element(filter).toHaveFocus();
    expect(switched).not.toHaveBeenCalled();
    expect(created).toEqual([]);
  });

  it("points at the filtered worktree and not at the row chosen before typing", async () => {
    const { screen, switched, created } = await renderSwitcher(
      undefined,
      repositoryRefs({
        worktrees: [
          worktree(mainPath, "main"),
          ...Array.from({ length: 7 }, (_, index) =>
            worktree(`/trees/number-${index}`, `number-${index}`),
          ),
        ],
      }),
    );
    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: "New worktree…" }).hover();

    await screen
      .getByRole("combobox", { name: "Filter worktrees" })
      .fill("number-5");
    await userEvent.keyboard("{Enter}");

    expect(switched).toHaveBeenCalledWith("/trees/number-5");
    expect(created).toEqual([]);
  });

  it("stays open on Enter over a worktree whose folder is missing", async () => {
    const { screen, switched } = await renderSwitcher();
    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: /^spike/ }).hover();
    await userEvent.keyboard("{Enter}");

    await expect
      .element(screen.getByRole("button", { name: "Prune spike" }))
      .toBeVisible();
    expect(switched).not.toHaveBeenCalled();
  });

  it("starts counting changes on hover, keeps counting past a pointer leave and marks the list busy until they arrive", async () => {
    const counted = Promise.withResolvers<void>();
    const { screen, counting } = await renderSwitcher(counted.promise);

    const trigger = screen.getByRole("button", { name: "Main worktree" });
    await trigger.hover();
    await vi.waitFor(() => expect(counting).toHaveBeenCalledOnce());
    await trigger.unhover();
    await trigger.hover();
    await trigger.click();
    const list = screen.getByRole("listbox", { name: "Worktrees" });
    await expect.element(list).toHaveAttribute("aria-busy", "true");
    counted.resolve();

    await expect
      .element(screen.getByRole("option", { name: /1 unstaged, 1 staged$/ }))
      .toBeInTheDocument();
    await expect.element(list).toHaveAttribute("aria-busy", "false");
    expect(counting).toHaveBeenCalledOnce();
  });

  it("creates a branch worktree in the repository folder, or offers the worktree that already has it", async () => {
    const { screen, switched, created } = await renderSwitcher();

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: "New worktree…" }).click();
    await userEvent.keyboard("topic");
    await expect.element(screen.getByText("Open in topic")).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("combobox", { name: "Branch" }));
    await userEvent.keyboard("feature/x y");
    await expect
      .element(screen.getByRole("textbox", { name: "Folder" }))
      .toHaveValue("/trees/feature-x-y");
    await expect
      .element(screen.getByText("New branch feature/x-y from main"))
      .toBeInTheDocument();
    await screen.getByRole("textbox", { name: "Folder" }).click();
    await userEvent.keyboard("{Enter}");

    await vi.waitFor(() =>
      expect(created).toEqual([
        {
          repositoryId,
          worktreePath: mainPath,
          path: "/trees/feature-x-y",
          start: {
            _tag: "NewBranch",
            name: "feature/x-y",
            startPoint: commitId,
          },
        },
      ]),
    );
    expect(switched).toHaveBeenCalledWith("/trees/feature-x-y");
  });

  it("checks out a remote branch from origin with tracking unless a local branch has the name", async () => {
    const { screen, created } = await renderSwitcher();

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: "New worktree…" }).click();
    await userEvent.keyboard("topic");
    await expect.element(screen.getByText("Open in topic")).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("combobox", { name: "Branch" }));
    await userEvent.keyboard("team/beta");
    await expect
      .element(screen.getByText("Checks out origin/team/beta"))
      .toBeInTheDocument();
    await userEvent.keyboard("{Enter}");

    await vi.waitFor(() =>
      expect(created.map(({ start }) => start)).toEqual([
        {
          _tag: "NewBranch",
          name: "team/beta",
          startPoint: remoteCommitId,
          track: { name: "team/beta", remote: "origin" },
        },
      ]),
    );
  });

  it("suggests existing branches and takes a remote branch by its full name", async () => {
    const { screen, created } = await renderSwitcher();

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: "New worktree…" }).click();
    await userEvent.keyboard("{Escape}");
    await screen.getByRole("option", { name: "New worktree…" }).click();
    await userEvent.keyboard("beta");
    await expect
      .poll(() =>
        screen
          .getByRole("option")
          .elements()
          .map((option) => option.textContent),
      )
      .toEqual(["fork/team/beta", "origin/team/beta"]);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect
      .element(screen.getByRole("combobox", { name: "Branch" }))
      .toHaveValue("fork/team/beta");
    await expect
      .element(screen.getByRole("textbox", { name: "Folder" }))
      .toHaveValue("/trees/team-beta");
    await userEvent.keyboard("{Enter}");

    await vi.waitFor(() =>
      expect(created.map(({ start }) => start)).toEqual([
        {
          _tag: "NewBranch",
          name: "team/beta",
          startPoint: commitId,
          track: { name: "team/beta", remote: "fork" },
        },
      ]),
    );
  });

  it("names the main worktree and leaves out a folder named after its branch in the new interface", async () => {
    saveNewUi(true);
    onTestFinished(() => saveNewUi(false));
    const refs = repositoryRefs({
      worktrees: [
        worktree(mainPath, "main"),
        worktree("/trees/feature-x", "feature/x"),
        worktree("/trees/review", "feature/y"),
      ],
    });
    const shown = async (worktreePath: string) => {
      const { screen } = await renderSwitcher(undefined, refs, worktreePath);
      const trigger = screen.getByRole("button", { name: /worktree/i });
      await expect.element(trigger).toBeVisible();
      const { textContent } = trigger.element();
      await screen.unmount();
      return textContent;
    };

    expect(await shown(mainPath)).toBe("Main worktree");
    expect(await shown("/trees/feature-x")).toBe("Worktree");
    expect(await shown("/trees/review")).toBe("review");
  });

  it("asks for a first commit before a worktree in an empty repository", async () => {
    const { screen, created } = await renderSwitcher(
      undefined,
      repositoryRefs({
        worktrees: [
          {
            head: { branch: "main", commit: "0".repeat(40) },
            main: true,
            path: mainPath,
          },
        ],
      }),
    );

    await screen.getByRole("button", { name: "Main worktree" }).click();
    await screen.getByRole("option", { name: "New worktree…" }).click();
    await userEvent.keyboard("develop{Enter}");

    await expect.element(screen.getByText("No commits yet.")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Create" }))
      .toBeDisabled();
    expect(created).toEqual([]);
  });
});

async function renderSwitcher(
  counted: Promise<void> = Promise.resolve(),
  refs = switcherRefs(),
  worktreePath: string = mainPath,
) {
  const switched = vi.fn<(path: string) => void>();
  const removed: RemoveWorktree[] = [];
  const unlocked: WorktreeTarget[] = [];
  const created: CreateWorktree[] = [];
  const counting = vi.fn();
  const requests = fakeRequests(
    respond(RepositoryRefsApi.read, async () => refs),
    respond(RepositoryWorktreesApi.status, async () => {
      counting();
      await counted;
      return {
        worktrees: [
          worktreeChanges(mainPath),
          worktreeChanges(topicPath, { unstaged: 1, staged: 1 }),
          worktreeChanges(cleanPath),
          worktreeChanges(fixPath),
        ],
      };
    }),
    respond(RepositoryWorktreesApi.folder, async () => ({
      folder: "/trees",
      configured: true,
      separator: "/" as const,
    })),
    respond(RepositoryWorktreesApi.remove, async (command) => {
      if (command.confirmation === undefined)
        throw rejected(
          worktreeReview(command.target === topicPath ? ["notes.md"] : []),
        );
      removed.push(command);
      if (command.target === topicPath && removed.length === 1)
        throw rejected(worktreeReview(["notes.md"], "b".repeat(64), [".env"]));
      return {};
    }),
    respond(RepositoryWorktreesApi.unlock, async (command) => {
      unlocked.push(command);
      return {};
    }),
    respond(RepositoryWorktreesApi.create, async (command) => {
      created.push(command);
      return { worktreePath: command.path };
    }),
  );
  const screen = await render(
    <RepositoryScopeProvider
      scope={repositoryScope({ switchWorktree: switched, worktreePath })}
    >
      <WorktreeSwitcher />
    </RepositoryScopeProvider>,
    { environment: { requests }, queryClient: testChanges().queryClient },
  );
  return { screen, switched, removed, unlocked, created, counting };
}

function switcherRefs(): RepositoryRefs {
  return repositoryRefs({
    branches: [
      { name: "main", worktreePath: mainPath },
      { name: "topic", worktreePath: topicPath },
      { name: "fix", worktreePath: fixPath },
    ],
    remoteBranches: [
      { remote: "fork", name: "team/beta", target: commitId },
      { remote: "origin", name: "team/beta", target: remoteCommitId },
      { remote: "origin", name: "topic", target: remoteCommitId },
    ],
    worktrees: [
      worktree(mainPath, "main"),
      worktree(topicPath, "topic"),
      worktree(cleanPath, "clean"),
      { ...worktree(fixPath, "fix"), locked: "on the drive" },
      { ...worktree(spikePath, "spike"), missing: true },
    ],
  });
}

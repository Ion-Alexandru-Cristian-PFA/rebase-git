import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  RepositoryReflogApi,
  type ResetToCommit,
} from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  commitId,
  mainPath,
  reflogEntry,
  repositoryRefs,
  repositoryScope,
  worktree,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { ReflogPanel } from "#web/features/reflog/reflog-panel.tsx";
import { useResetActions } from "#web/features/reset/reset-actions.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const head = commitId;
const beforeRebase = "b".repeat(40);
const picked = "c".repeat(40);

describe("reflog panel", () => {
  it("groups a rebase and runs the row menu actions", async () => {
    const reflog = reflogFixture();
    const shown = vi.fn(async (_oid: string) => undefined);
    const screen = await renderPanel(reflog, shown);
    const onNoBranch = screen.getByText("On no branch");

    const rebase = screen.getByRole("treeitem", { name: /Rebased onto main/ });
    await expect.element(rebase).toHaveAttribute("aria-expanded", "false");
    await expect.element(onNoBranch).not.toBeInTheDocument();
    await rebase.click();
    await userEvent.keyboard("{ArrowRight}");
    await expect
      .element(screen.getByRole("treeitem", { name: /pick Add retry/ }))
      .toBeVisible();

    await screen
      .getByRole("treeitem", { name: /Retry checkout on timeout/ })
      .click({ button: "right" });
    await expect.element(onNoBranch).toBeVisible();
    await screen.getByRole("menuitem", { name: /Show in graph/ }).click();
    expect(shown).toHaveBeenCalledWith(beforeRebase);

    await screen
      .getByRole("treeitem", { name: /Retry checkout on timeout/ })
      .click({ button: "right" });
    await expect
      .poll(
        () => screen.getByRole("menu").getByRole("separator").elements().length,
      )
      .toBe(2);
    await screen.getByRole("menuitem", { name: "Reset" }).click();
    await screen
      .getByRole("menuitem", { name: "Keep changes unstaged" })
      .click();
    await vi.waitFor(() =>
      expect(reflog.resets).toEqual([
        expect.objectContaining({
          target: beforeRebase,
          mode: "mixed",
          expectedHead: head,
        }),
      ]),
    );
  });

  it("shows a clicked commit in the graph and opens its details with a double click or Enter", async () => {
    const selected = vi.fn();
    const opened = vi.fn();
    const screen = await renderPanel(reflogFixture(), undefined, {
      onSelectCommit: selected,
      onOpenDetails: opened,
    });
    const retry = screen.getByRole("treeitem", {
      name: /Retry checkout on timeout/,
    });

    await retry.click();
    expect(selected.mock.calls).toEqual([[beforeRebase]]);
    expect(opened).not.toHaveBeenCalled();
    await retry.dblClick();
    expect(opened.mock.calls).toEqual([[beforeRebase]]);
    await userEvent.keyboard("{ArrowUp}{Enter}");

    expect(selected.mock.calls.at(-1)).toEqual([head]);
    expect(opened.mock.calls.at(-1)).toEqual([head]);
  });

  it("acts on the commit a row moved away from", async () => {
    const shown = vi.fn(async (_oid: string) => undefined);
    const screen = await renderPanel(reflogFixture(), shown);
    const moved = screen.getByRole("treeitem", { name: /Rebased onto main/ });

    await moved.click({ button: "right" });
    await screen
      .getByRole("menuitem", {
        name: `Previous commit ${beforeRebase.slice(0, 7)}`,
      })
      .click();
    await screen
      .getByRole("menu", { name: /Previous commit/ })
      .getByRole("menuitem", { name: "Show in graph" })
      .click();

    expect(shown).toHaveBeenCalledWith(beforeRebase);
  });

  it("shows a toast when the commit cannot be shown in the graph", async () => {
    const screen = await renderPanel(reflogFixture(), async () => {
      throw new Error("The commit is not in the cached history.");
    });

    await screen
      .getByRole("treeitem", { name: /Retry checkout on timeout/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: /Show in graph/ }).click();

    await expect
      .element(screen.getByText("The commit is not in the cached history."))
      .toBeVisible();
  });

  it("renders only visible reflog rows and keeps keyboard navigation across them", async () => {
    const count = 400;
    const baseTime = Math.floor(Date.now() / 1_000);
    const entries = Array.from({ length: count }, (_, index) =>
      reflogEntry({
        description: `Entry ${index + 1}`,
        subject: `Entry ${index + 1}`,
        oid: `${(index + 1).toString(16).padStart(40, "0")}`,
        recordedAt: baseTime - index * 3_600,
      }),
    );
    const requests = fakeRequests(
      idleOperation,
      respond(RepositoryRefsApi.read, async () =>
        repositoryRefs({
          branches: [{ name: "main", target: head, worktreePath: mainPath }],
          worktrees: [worktree(mainPath, "main")],
        }),
      ),
      respond(RepositoryReflogApi.read, async () => ({
        truncated: false,
        entries,
      })),
    );
    const screen = await renderPanel({ requests, resets: [] });
    await expect
      .element(screen.getByRole("treeitem", { name: /Entry 1\b/ }))
      .toBeVisible();
    expect(screen.getByRole("treeitem").elements().length).toBeLessThan(count);

    await screen.getByRole("treeitem", { name: /Entry 2\b/ }).click();
    await userEvent.keyboard("{End}");
    const last = screen.getByRole("treeitem", {
      name: new RegExp(`Entry ${count}\\b`),
    });
    await expect.element(last).toHaveAttribute("aria-selected", "true");
    await expect.element(last).toBeInViewport();
    await userEvent.keyboard("{ArrowUp}");
    await expect
      .element(
        screen.getByRole("treeitem", {
          name: new RegExp(`Entry ${count - 1}\\b`),
        }),
      )
      .toHaveAttribute("aria-selected", "true");
    await userEvent.wheel(screen.getByRole("tree"), {
      delta: { y: -4_000 },
    });
    await expect
      .element(screen.getByRole("treeitem", { name: /Entry 380\b/ }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.element(screen.getByRole("menu")).toBeVisible();
  });
});

function reflogFixture() {
  const resets: ResetToCommit[] = [];
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryRefsApi.read, async () =>
      repositoryRefs({
        branches: [
          {
            name: "feature/retry",
            target: head,
            worktreePath: mainPath,
          },
        ],
        worktrees: [worktree(mainPath, "feature/retry")],
      }),
    ),
    respond(RepositoryReflogApi.read, async () => ({
      truncated: false,
      entries: [
        reflogEntry({
          action: "rebase",
          description: "Rebased onto main",
          oid: head,
          previousOid: beforeRebase,
          steps: [{ oid: picked, label: "pick", description: "Add retry" }],
        }),
        reflogEntry({
          description: "Retry checkout on timeout",
          subject: "Retry checkout on timeout",
          oid: beforeRebase,
          orphaned: true,
        }),
      ],
    })),
    respond(RepositoryReflogApi.reset, async (command) => {
      resets.push(command);
      return { head: command.target };
    }),
  );
  return { requests, resets };
}

function renderPanel(
  reflog: ReturnType<typeof reflogFixture>,
  onShowInGraph: (oid: string) => Promise<void> = async () => undefined,
  handlers: CommitHandlers = {},
) {
  return render(
    <RepositoryScopeProvider scope={repositoryScope()}>
      <div style={{ height: 480 }}>
        <ResetReflogPanel onShowInGraph={onShowInGraph} {...handlers} />
      </div>
    </RepositoryScopeProvider>,
    { environment: { requests: reflog.requests } },
  );
}

interface CommitHandlers {
  readonly onSelectCommit?: (oid: string) => void;
  readonly onOpenDetails?: (oid: string) => void;
}

function ResetReflogPanel({
  onShowInGraph,
  onOpenDetails = () => undefined,
  ...handlers
}: CommitHandlers & {
  readonly onShowInGraph: (oid: string) => Promise<void>;
}) {
  const reset = useResetActions();
  return (
    <ReflogPanel
      {...handlers}
      onOpenDetails={onOpenDetails}
      onShowInGraph={onShowInGraph}
      reset={reset}
    />
  );
}

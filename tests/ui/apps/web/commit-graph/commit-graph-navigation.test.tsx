import { createRef, useState } from "react";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import type {
  RepositoryCommit,
  RepositoryHistoryRefTarget,
} from "#contracts/repository-history/repository-history.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  CommitGraphFixture,
  history,
  historyOid,
  historyReader,
  mergeHistory,
  renderGraph,
  SearchableCommitGraph,
} from "#tests-support/commit-graph-fixture.tsx";
import {
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  mainPath,
  repositoryRefs,
  repositoryScope,
  topicPath,
} from "#tests-support/fixtures.ts";
import { historyCommit } from "#tests-support/history.ts";
import { waitForObservation } from "#tests-support/observation.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import type { CommitGraphHandle } from "#web/features/commit-graph/commit-graph.tsx";
import { saveRepositoryHistoryOrder } from "#web/features/repository-history/history-order.ts";
import type { HistoryQuery } from "#web/features/repository-history/history-worker-protocol.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

describe("commit graph navigation", () => {
  it("opens on HEAD and returns to the place left in each worktree", async () => {
    const reader = historyReader({ commits: history(200), status: "ready" });
    const checkouts = [
      { path: mainPath, commit: 60 },
      { path: topicPath, commit: 120 },
    ];
    const environment = {
      requests: fakeRequests(
        idleOperation,
        respond(RepositoryRefsApi.read, async () =>
          repositoryRefs({
            worktrees: checkouts.map(({ path, commit }) => ({
              path,
              main: path === mainPath,
              head: { commit: historyOid(commit) },
            })),
          }),
        ),
      ),
    };
    const graphIn = (worktreePath: string) => (
      <div style={{ height: 520, width: 900 }}>
        <RepositoryScopeProvider scope={repositoryScope({ worktreePath })}>
          <CommitGraphFixture
            reader={reader}
            roots={[{ name: "main", oid: historyOid(0), type: "branch" }]}
          />
        </RepositoryScopeProvider>
      </div>
    );
    const first = await render(graphIn(mainPath), { environment });
    const grid = first.getByRole("grid");
    const row = (index: number) =>
      grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    await expect.element(row(60)).toBeInViewport({ ratio: 1 });
    await expect.element(row(60)).toHaveAttribute("data-active", "true");

    await row(64).click();
    grid.element().scrollTop += 26 * 3;
    const left = grid.element().scrollTop;

    await first.rerender(graphIn(topicPath));
    await expect.element(row(120)).toBeInViewport({ ratio: 1 });
    await expect.element(row(120)).toHaveAttribute("data-active", "true");

    await first.rerender(graphIn(mainPath));
    await expect.element(row(64)).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => grid.element().scrollTop).toBe(left);

    await first.unmount();
    const second = await render(graphIn(mainPath), { environment });
    const reopened = second.getByRole("grid");
    await expect
      .element(reopened.getByRole("row", { name: /^Commit 64,/ }))
      .toHaveAttribute("aria-selected", "true");
    await expect.poll(() => reopened.element().scrollTop).toBe(left);
  });

  it("follows a branch switch until the user picks a commit", async () => {
    const reader = historyReader({ commits: history(20), status: "ready" });
    const { queryClient, publish } = testChanges();
    const scope = repositoryScope();
    let head = { branch: "main", commit: historyOid(0) };
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <RepositoryScopeProvider scope={scope}>
          <CommitGraphFixture
            reader={reader}
            roots={[{ name: "main", oid: historyOid(0), type: "branch" }]}
          />
        </RepositoryScopeProvider>
      </div>,
      {
        queryClient,
        environment: {
          requests: fakeRequests(
            idleOperation,
            respond(RepositoryRefsApi.read, async () =>
              repositoryRefs({
                worktrees: [{ path: mainPath, main: true, head }],
              }),
            ),
          ),
        },
      },
    );
    const row = (index: number) =>
      screen.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    const switchTo = (branch: string, index: number) => {
      head = { branch, commit: historyOid(index) };
      flushSync(() => publish([scope.repositoryId], "Refs"));
    };
    await expect.element(row(0)).toHaveAttribute("data-active", "true");

    switchTo("topic", 4);
    await expect.element(row(4)).toHaveAttribute("data-active", "true");

    await row(6).click();
    switchTo("main", 0);
    await expect.element(row(0)).toHaveAttribute("aria-current", "true");
    await expect.element(row(6)).toHaveAttribute("aria-selected", "true");
  });

  it("selects a loaded row in the same task as the arrow key", async () => {
    const reader = historyReader({ commits: history(20), status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    const target = grid.getByRole("row", { name: /^Commit 1,/ });
    await expect.element(target).toBeVisible();

    grid.element().focus();
    grid.element().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      }),
    );
    await Promise.resolve();

    expect(target.element().getAttribute("aria-selected")).toBe("true");
  });

  it("keeps a search result far below the first rows in view", async () => {
    const reader = historyReader({ commits: history(360), status: "ready" });
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <SearchableCommitGraph
          reader={reader}
          roots={[{ name: "main", type: "branch", oid: historyOid(0) }]}
        />
      </div>,
    );
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    await screen.getByRole("searchbox").fill("Commit 112");
    await screen.getByRole("button", { name: /Commit 112 Alex/ }).click();
    const target = grid.getByRole("row", { name: /^Commit 112,/ });
    await expect.element(target).toHaveAttribute("aria-selected", "true");
    await waitForObservation(() => {
      const bounds = grid.element().getBoundingClientRect();
      const row = target.element().getBoundingClientRect();
      expect(row.top).toBeGreaterThanOrEqual(bounds.top + 28);
      expect(row.bottom).toBeLessThanOrEqual(bounds.bottom);
    });
  });

  it("walks through search results with Enter, also outside the shown history", async () => {
    const commits = [
      ...history(3),
      { ...historyCommit("other", [], 9), subject: "Commit other" },
    ];
    const reader = historyReader({ commits, status: "ready" });
    reader.publish({
      refTargets: [
        { name: "main", oid: historyOid(0), type: "branch" },
        { name: "other", oid: "other", type: "branch" },
      ],
    });
    const reveal = vi.fn();
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <SearchableCommitGraph
          reader={reader}
          roots={[{ name: "main", type: "branch", oid: historyOid(0) }]}
          historyScope={{ reveal }}
        />
      </div>,
    );
    const grid = screen.getByRole("grid");
    const search = screen.getByRole("searchbox");
    await search.fill("Commit");
    await expect
      .element(screen.getByRole("button", { name: /^Commit other/ }))
      .toBeVisible();

    for (const index of [0, 1, 2]) {
      await userEvent.keyboard("{Enter}");
      await expect
        .element(
          grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) }),
        )
        .toHaveAttribute("aria-selected", "true");
      await expect.element(search).toHaveFocus();
    }
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => reveal)
      .toHaveBeenCalledWith({ _tag: "LocalBranch", name: "other" });
    await expect.element(search).toHaveFocus();
  });

  it("jumps between the ends of a far edge by its arrows and by Alt+Shift+Arrow", async () => {
    const reader = historyReader({
      commits: [
        historyCommit("feature", [historyOid(100)], 1),
        ...history(120),
      ],
      status: "ready",
    });
    const screen = await renderGraph(reader, [
      { name: "main", oid: historyOid(0), type: "branch" },
      { name: "feature", oid: "feature", type: "branch" },
    ]);
    const grid = screen.getByRole("grid");
    const parent = grid.getByRole("row", { name: /^Commit 100,/ });
    const child = grid.getByRole("row", { name: /^Commit feature,/ });

    await screen
      .getByRole("button", {
        name: `Go to parent ${historyOid(100).slice(0, 8)}`,
      })
      .click();
    await expect.element(parent).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Alt>}{Shift>}{ArrowUp}{/Shift}{/Alt}");
    await expect.element(child).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Alt>}{Shift>}{ArrowDown}{/Shift}{/Alt}");
    await expect.element(parent).toHaveAttribute("aria-selected", "true");
  });

  it("jumps to the parent each arrow belongs to when a merge has two far parents", async () => {
    const reader = historyReader({
      commits: [
        historyCommit("merge", [historyOid(100), historyOid(110)], 1),
        ...history(120),
      ],
      status: "ready",
    });
    const screen = await renderGraph(reader, [
      { name: "main", oid: historyOid(0), type: "branch" },
      { name: "merge", oid: "merge", type: "branch" },
    ]);
    const grid = screen.getByRole("grid");
    const arrows = screen.getByRole("button", { name: /^Go to parent / });
    await expect.element(arrows.first()).toBeVisible();

    await arrows.first().click();
    await expect
      .element(grid.getByRole("row", { name: /^Commit 100,/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("does not offer to expand a merge whose side is already revealed", async () => {
    const commits = mergeHistory().map((commit, index) =>
      index === 1
        ? { ...commit, parents: [historyOid(5), historyOid(2)] }
        : commit,
    );
    const reader = historyReader({ commits, status: "ready" });
    const screen = await renderGraph(reader);
    await screen.getByRole("button", { name: "Expand merge Commit 0" }).click();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 2,/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Expand merge Commit 1" }))
      .not.toBeInTheDocument();
    await screen
      .getByRole("button", { name: "Collapse merge Commit 0" })
      .click();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 2,/ }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Expand merge Commit 1" }))
      .toBeVisible();
  });

  it("shows the containing branch of a search result until the search is cleared", async () => {
    const commits = history(6);
    const main = { name: "main", type: "branch" as const, oid: historyOid(3) };
    const feature = {
      name: "feature/search",
      type: "branch" as const,
      oid: historyOid(0),
    };
    const reader = historyReader({ commits, status: "ready" });
    reader.publish({ refTargets: [main, feature] });
    function Workspace() {
      const [roots, setRoots] = useState<readonly RepositoryHistoryRefTarget[]>(
        [main],
      );
      return (
        <div style={{ height: 520, width: 900 }}>
          <SearchableCommitGraph
            reader={reader}
            roots={roots}
            historyScope={{
              scope: {
                _tag: "Custom",
                selections: roots.map((root) => ({
                  _tag: "LocalBranch" as const,
                  name: root.name,
                })),
              },
              selections: roots.map((root) => ({
                _tag: "LocalBranch" as const,
                name: root.name,
              })),
              reveal: (target) =>
                setRoots(target === undefined ? [main] : [main, feature]),
            }}
          />
        </div>
      );
    }
    const screen = await render(<Workspace />);
    await expect
      .element(screen.getByRole("row", { name: /^Commit 3,/ }))
      .toBeVisible();
    await screen
      .getByRole("searchbox", { name: "Search history" })
      .fill("Commit 1");
    await screen.getByRole("button", { name: /Commit 1 Alex/ }).click();
    await expect
      .element(
        screen
          .getByRole("region", { name: "Shown in history" })
          .getByText("feature/search"),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 1,/ }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByRole("row", { name: /^Commit 1,/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("dialog", { name: "History search results" }))
      .not.toBeInTheDocument();

    await screen.getByRole("button", { name: "Clear history search" }).click();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 1,/ }))
      .not.toBeInTheDocument();
  });

  it("acknowledges expansion immediately and lets collapse supersede a pending read", async () => {
    const reader = historyReader({ commits: mergeHistory(), status: "ready" });
    const screen = await renderGraph(reader);
    const expand = screen.getByRole("button", {
      name: "Expand merge Commit 0",
    });
    await expect.element(expand).toBeVisible();
    const release = Promise.withResolvers<void>();
    reader.hold = release.promise;
    await expand.click();
    const collapse = screen.getByRole("button", {
      name: "Collapse merge Commit 0",
    });
    await expect.element(collapse).toBeVisible();
    const row = screen.getByRole("row", { name: /^Commit 0,/ });
    await expect.element(row).toHaveAttribute("aria-busy", "true");
    await collapse.click();
    await expect.element(expand).toBeVisible();
    await expect.element(row).not.toHaveAttribute("aria-busy", "true");
    reader.hold = undefined;
    flushSync(() => release.resolve());
    await expect.element(expand).toBeVisible();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 2,/ }))
      .not.toBeInTheDocument();
  });

  it("discards rows and selection when the cached history is cleared", async () => {
    const reader = historyReader({ commits: history(2), status: "ready" });
    const screen = await renderGraph(reader);
    await screen.getByRole("row", { name: /^Commit 0,/ }).click();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "true");
    flushSync(() => {
      reader.replace([]);
      reader.publish({ status: "empty", synchronization: "idle" });
    });
    await expect
      .element(screen.getByRole("status", { name: "Empty commit history" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 0,/ }))
      .not.toBeInTheDocument();
    flushSync(() => {
      reader.replace(history(2));
      reader.publish({ status: "ready", synchronization: "complete" });
    });
    await expect
      .element(screen.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "false");
  });

  it("keeps the inspected commit while a filter hides it and finds it again", async () => {
    const commits = [
      historyCommit(historyOid(10), [historyOid(11)], 9, "Side tip"),
      historyCommit(historyOid(11), [historyOid(2)], 8, "Side base"),
      ...history(4),
    ];
    const reader = historyReader({ commits, status: "ready" });
    reader.publish({
      refTargets: [{ name: "side", oid: historyOid(10), type: "branch" }],
    });
    const inspected = vi.fn<(oid: string | undefined) => void>();
    const main = { name: "main", oid: historyOid(0), type: "branch" as const };
    const side = { name: "side", oid: historyOid(10), type: "branch" as const };
    const graph = (roots: readonly (typeof main)[]) => (
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          reader={reader}
          roots={roots}
          onActiveCommitChange={inspected}
        />
      </div>
    );
    const screen = await render(graph([main, side]));
    const grid = screen.getByRole("grid");
    const hidden = grid.getByRole("row", { name: /^Side base,/ });
    await hidden.click();
    await expect.poll(() => inspected).toHaveBeenLastCalledWith(historyOid(11));
    inspected.mockClear();

    await screen.rerender(graph([main]));

    await expect.element(hidden).not.toBeInTheDocument();
    await expect.element(grid).toHaveAttribute("aria-busy", "false");
    await expect.element(grid).not.toHaveAttribute("aria-activedescendant");

    await screen.rerender(graph([main, side]));

    await expect
      .element(grid)
      .toHaveAttribute("aria-activedescendant", `commit-${historyOid(11)}`);
    expect(inspected).not.toHaveBeenCalled();
  });

  it("moves on to the replacement when the inspected commit was rewritten", async () => {
    const [tip, ...older] = history(3);
    const reader = historyReader({
      commits: [tip as RepositoryCommit, ...older],
      status: "ready",
    });
    const graph = (oid: string) => (
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          reader={reader}
          roots={[{ name: "main", oid, type: "branch" }]}
        />
      </div>
    );
    const screen = await render(graph(historyOid(0)));
    await screen.getByRole("row", { name: /^Commit 0,/ }).click();

    flushSync(() =>
      reader.replace([
        historyCommit(historyOid(9), [historyOid(1)], 9, "Amended"),
        ...older,
      ]),
    );
    await screen.rerender(graph(historyOid(9)));

    await expect
      .element(screen.getByRole("grid"))
      .toHaveAttribute("aria-activedescendant", `commit-${historyOid(9)}`);
  });

  it("moves the selection beyond the rows in view and retries a failed read", async () => {
    const reader = historyReader({ commits: history(1_000), status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    await expect.element(grid).toHaveAttribute("aria-rowcount", "1001");
    grid.element().focus();
    await userEvent.keyboard("{End}");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 999,/ }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Home}");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "true");
    const ask = reader.ask;
    let failures = 1;
    vi.spyOn(reader, "ask").mockImplementation((query, signal) =>
      query._tag === "Rows" && failures-- > 0
        ? Promise.reject({ _tag: "StorageUnavailable" })
        : ask(query, signal),
    );
    grid.element().scrollTop = 800 * 26;
    grid.element().dispatchEvent(new Event("scroll"));
    await expect
      .element(screen.getByRole("alert"))
      .toMatchTextContent(/^The browser's storage is full or blocked\./);
    await screen.getByRole("button", { name: "Retry" }).click();
    await expect
      .element(grid.getByRole("row", { name: /^Commit 801,/ }))
      .toBeVisible();
  });

  it("shows the selected commit again before the keyboard opens its menu", async () => {
    const screen = await renderGraph(
      historyReader({ commits: history(1_000), status: "ready" }),
    );
    const grid = screen.getByRole("grid");
    const first = grid.getByRole("row", { name: /^Commit 0,/ });
    await first.click();
    grid.element().scrollTop = 600 * 26;
    grid.element().dispatchEvent(new Event("scroll"));
    await expect
      .element(grid.getByRole("row", { name: /^Commit 600,/ }))
      .toBeVisible();
    await expect.element(first).not.toBeInTheDocument();

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.element(first).toBeVisible();
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect.element(screen.getByRole("menu")).toBeVisible();
  });

  it("reads only the rows a scrolled window lacks", async () => {
    const reader = historyReader({ commits: history(1_000), status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    const top = lastRows(reader.asked);

    grid.element().scrollTop = 150 * 26;
    grid.element().dispatchEvent(new Event("scroll"));
    await expect
      .element(grid.getByRole("row", { name: /^Commit 150,/ }))
      .toHaveAttribute("aria-rowindex", "152");
    expect(lastRows(reader.asked)?.start).toBe(top?.end);
    grid.element().scrollTop = 600 * 26;
    grid.element().dispatchEvent(new Event("scroll"));
    await expect
      .element(grid.getByRole("row", { name: /^Commit 600,/ }))
      .toBeVisible();
    const below = lastRows(reader.asked);
    grid.element().scrollTop = 395 * 26;
    grid.element().dispatchEvent(new Event("scroll"));

    await expect
      .element(grid.getByRole("row", { name: /^Commit 395,/ }))
      .toHaveAttribute("aria-rowindex", "397");
    expect(lastRows(reader.asked)?.end).toBe(below?.start);
  });

  it("rereads the whole window when history changed before it was announced", async () => {
    const commits = history(1_000);
    const reader = historyReader({ commits, status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    reader.replace(
      commits.flatMap((commit, index) =>
        index === 1
          ? []
          : index === 0
            ? [{ ...commit, parents: [historyOid(2)] }]
            : [commit],
      ),
      false,
    );

    grid.element().scrollTop = 150 * 26;
    grid.element().dispatchEvent(new Event("scroll"));

    await expect
      .element(grid.getByRole("row", { name: /^Commit 150,/ }))
      .toHaveAttribute("aria-rowindex", "151");
  });

  it("scrolls to a located commit once the graph shows its row", async () => {
    const reader = historyReader({ commits: history(20), status: "ready" });
    const handle = createRef<CommitGraphHandle>();
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          ref={handle}
          reader={reader}
          roots={[{ name: "main", type: "branch", oid: historyOid(0) }]}
        />
      </div>,
    );
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();

    reader.replace(history(400), false);
    await handle.current?.navigateToOid(historyOid(350));
    flushSync(() => reader.publish({}));

    const target = grid.getByRole("row", { name: /^Commit 350,/ });
    await expect.element(target).toHaveAttribute("aria-selected", "true");
    await expect.element(target).toBeVisible();
  });

  it("lets a row click supersede a pending direct navigation", async () => {
    const reader = historyReader({ commits: history(400), status: "ready" });
    const handle = createRef<CommitGraphHandle>();
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          ref={handle}
          reader={reader}
          roots={[{ name: "main", type: "branch", oid: historyOid(0) }]}
        />
      </div>,
    );
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    const release = Promise.withResolvers<void>();
    reader.hold = release.promise;
    const jump = handle.current?.navigateToOid(historyOid(350));
    reader.hold = undefined;
    await grid.getByRole("row", { name: /^Commit 1,/ }).click();
    release.resolve();
    await jump;
    await expect
      .element(grid.getByRole("row", { name: /^Commit 1,/ }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 2,/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("jumps to a hidden nested line outside the first page and retains nested expansion after collapse", async () => {
    const commits = history(360).map((commit, index) => ({
      ...commit,
      parents:
        index === 0
          ? [historyOid(1), historyOid(250)]
          : index === 250
            ? [historyOid(251), historyOid(320)]
            : [100, 280, 359].includes(index)
              ? []
              : commit.parents,
    }));
    const reader = historyReader({ commits, status: "ready" });
    const handle = createRef<CommitGraphHandle>();
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          ref={handle}
          reader={reader}
          roots={[{ name: "main", type: "branch", oid: historyOid(0) }]}
        />
      </div>,
    );
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    await handle.current?.navigateToOid(historyOid(350));
    await expect
      .element(grid.getByRole("row", { name: /^Commit 350,/ }))
      .toHaveAttribute("aria-selected", "true");
    await waitForObservation(() => {
      const bounds = grid.element().getBoundingClientRect();
      const target = grid
        .getByRole("row", { name: /^Commit 350,/ })
        .element()
        .getBoundingClientRect();
      expect(target.top).toBeGreaterThanOrEqual(bounds.top + 28);
      expect(target.bottom).toBeLessThanOrEqual(bounds.bottom);
    });
    grid.element().focus();
    await userEvent.keyboard("{Home}");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    await screen
      .getByRole("button", { name: "Collapse merge Commit 0" })
      .click();
    await expect
      .element(screen.getByRole("button", { name: "Expand merge Commit 0" }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Expand merge Commit 0" }).click();
    await expect
      .poll(() => lastRows(reader.asked)?.scope.expanded)
      .toContainEqual({
        childOid: historyOid(250),
        parentOid: historyOid(320),
      });
    await handle.current?.navigateToOid(historyOid(350));
    await expect
      .element(grid.getByRole("row", { name: /^Commit 350,/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("reveals only the requested parent of an octopus merge when locating a commit", async () => {
    const commits = history(6).map((commit, index) => ({
      ...commit,
      parents:
        index === 0
          ? [historyOid(1), historyOid(3), historyOid(5)]
          : index === 2 || index === 4
            ? []
            : commit.parents,
    }));
    const reader = historyReader({ commits, status: "ready" });
    const handle = createRef<CommitGraphHandle>();
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          ref={handle}
          reader={reader}
          roots={[{ name: "main", type: "branch", oid: historyOid(0) }]}
        />
      </div>,
    );
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    await handle.current?.navigateToOid(historyOid(3));
    await expect
      .element(grid.getByRole("row", { name: /^Commit 3,/ }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 5,/ }))
      .not.toBeInTheDocument();
  });

  it("keeps active movement separate from ordered range and toggle selection", async () => {
    const screen = await renderGraph(
      historyReader({ commits: history(8), status: "ready" }),
    );
    const grid = screen.getByRole("grid");
    const row = (index: number) =>
      grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    await row(1).click();
    await userEvent.keyboard("{Shift>}");
    await row(4).click();
    await userEvent.keyboard("{/Shift}");
    for (const index of [1, 2, 3, 4])
      await expect.element(row(index)).toHaveAttribute("aria-selected", "true");
    expect(document.getSelection()?.toString()).toBe("");
    await userEvent.keyboard("{Control>}{ArrowDown}{/Control}");
    await expect
      .element(grid)
      .toHaveAttribute(
        "aria-activedescendant",
        `commit-${(5).toString(16).padStart(40, "0")}`,
      );
    await expect.element(row(5)).toHaveAttribute("aria-selected", "false");
    await userEvent.keyboard(" ");
    await expect.element(row(5)).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Escape}");
    expect(
      grid
        .getByRole("row")
        .all()
        .filter((row) => row.element().hasAttribute("aria-rowindex"))
        .every(
          (candidate) =>
            candidate.element().getAttribute("aria-selected") === "false",
        ),
    ).toBe(true);
    await expect.element(grid).toHaveFocus();
  });

  it.each([
    {
      name: "Ctrl+A",
      keys: "{Control>}a{/Control}",
      shown: 1,
      across: "{Control>}{End}{/Control}",
      hidden: 399,
    },
    {
      name: "Shift+End",
      keys: "{Shift>}{End}{/Shift}",
      shown: 399,
      across: "{Control>}{Home}{/Control}",
      hidden: 1,
    },
    {
      name: "Shift+ArrowUp from the last commit",
      reach: "{Control>}{End}{/Control}",
      keys: "{Shift>}{ArrowUp}{/Shift}",
      shown: 397,
      across: "{Control>}{Home}{/Control}",
      hidden: 1,
    },
    {
      name: "Shift+End below older commits",
      keys: "{Shift>}{End}{/Shift}",
      changed: history(401),
      shown: 400,
      across: "{Control>}{Home}{/Control}",
      hidden: 1,
    },
  ])(
    "finishes $name when the history changes meanwhile",
    async ({ reach, keys, changed, shown, across, hidden }) => {
      const commits = history(400);
      const reader = historyReader({ commits, status: "ready" });
      const held = Promise.withResolvers<void>();
      let hold: Promise<void> | undefined;
      const ask = reader.ask;
      const asked = vi.spyOn(reader, "ask");
      asked.mockImplementation(async (query, signal) => {
        if (query._tag === "Oids") await hold;
        return ask(query, signal);
      });
      const screen = await renderGraph(reader);
      const grid = screen.getByRole("grid");
      const row = (index: number) =>
        grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
      await row(1).click();
      if (reach !== undefined) {
        await userEvent.keyboard(reach);
        await expect.element(row(399)).toBeVisible();
        await expect
          .element(grid)
          .toHaveAttribute(
            "aria-activedescendant",
            `commit-${historyOid(399)}`,
          );
      }
      hold = held.promise;
      asked.mockClear();
      await userEvent.keyboard(keys);
      await expect
        .poll(() => asked.mock.calls.map(([query]) => query._tag))
        .toContain("Oids");
      hold = undefined;

      const [tip, ...older] = commits;
      flushSync(() =>
        reader.replace(
          changed ?? [
            { ...(tip as RepositoryCommit), parents: [historyOid(1_000)] },
            historyCommit(historyOid(1_000), [historyOid(1)], 0, "Inserted"),
            ...older,
          ],
        ),
      );
      await expect.element(grid).toHaveAttribute("aria-rowcount", "402");
      held.resolve();

      await expect.element(row(shown)).toHaveAttribute("aria-selected", "true");
      await userEvent.keyboard(across);
      await expect
        .element(row(hidden))
        .toHaveAttribute("aria-selected", "true");
    },
  );

  it("finishes Shift+End when its answer arrives before the changed rows", async () => {
    const commits = history(400);
    const reader = historyReader({ commits, status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    const row = (index: number) =>
      grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    await row(1).click();
    const held = {
      Oids: Promise.withResolvers<void>(),
      Rows: Promise.withResolvers<void>(),
    };
    const ask = reader.ask;
    const asked = vi.spyOn(reader, "ask");
    asked.mockImplementation(async (query, signal) => {
      if (query._tag === "Oids" || query._tag === "Rows")
        await held[query._tag].promise;
      return ask(query, signal);
    });
    const answers = (tag: "Oids" | "Rows") =>
      asked.mock.results.filter(
        (_, index) => asked.mock.calls[index]?.[0]._tag === tag,
      );
    await userEvent.keyboard("{Shift>}{End}{/Shift}");
    await expect.poll(() => answers("Rows")).not.toHaveLength(0);
    await expect.poll(() => answers("Oids")).not.toHaveLength(0);

    const [tip, ...older] = commits;
    reader.replace([
      { ...(tip as RepositoryCommit), parents: [historyOid(1_000)] },
      historyCommit(historyOid(1_000), [historyOid(1)], 0, "Inserted"),
      ...older,
    ]);
    held.Oids.resolve();
    await Promise.all(answers("Oids").map(({ value }) => value));
    held.Rows.resolve();

    await expect.element(row(399)).toHaveAttribute("aria-selected", "true");
  });

  it("extends Shift+End to older commits that arrive while its range is read", async () => {
    const reader = historyReader({ commits: history(400), status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    const row = (index: number) =>
      grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    await row(1).click();
    const held = Promise.withResolvers<void>();
    const ask = reader.ask;
    const asked = vi.spyOn(reader, "ask");
    const range = { _tag: "Oids", start: 1, end: 400 };
    asked.mockImplementation(async (query, signal) => {
      if (query._tag === "Oids" && query.start === range.start)
        await held.promise;
      return ask(query, signal);
    });
    await userEvent.keyboard("{Shift>}{End}{/Shift}");
    await expect
      .poll(() => asked.mock.calls.map(([query]) => query))
      .toContainEqual(expect.objectContaining(range));

    reader.replace(history(401));
    held.resolve();

    await expect.element(row(400)).toHaveAttribute("aria-selected", "true");
  });

  it("finishes Ctrl+A without reopening a menu that was closed meanwhile", async () => {
    const reader = historyReader({ commits: history(400), status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    const row = (index: number) =>
      grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    await row(1).click();
    const held = Promise.withResolvers<void>();
    reader.hold = held.promise;
    await userEvent.keyboard("{Control>}a{/Control}");
    await row(3).click({ button: "right" });
    await expect.element(screen.getByRole("menu")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
    held.resolve();

    await expect.element(row(2)).toHaveAttribute("aria-selected", "true");
    await expect
      .element(grid)
      .toHaveAttribute("aria-activedescendant", `commit-${historyOid(1)}`);
  });

  it("selects a range past every operation limit without reading its commit ids", async () => {
    const reader = historyReader({ commits: history(2_500), status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    const row = (index: number) =>
      grid.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    await row(0).click();
    await userEvent.keyboard("{Shift>}{End}{/Shift}");
    await expect.element(row(2_499)).toHaveAttribute("aria-selected", "true");
    await expect.element(row(2_480)).toHaveAttribute("aria-selected", "true");
    expect(
      reader.asked.filter(
        (query) => query._tag === "Oids" && query.end - query.start > 1,
      ),
    ).toEqual([]);
  });

  it("expands nested merge lines without selecting them and clears a selection hidden by collapse", async () => {
    const commits = mergeHistory();
    const merge = commits[0];
    const side = commits[2];
    const nested = commits[4];
    if (!merge || !side || !nested) throw new Error("Missing fixture");
    const reader = historyReader({ commits, status: "ready" });
    reader.publish({
      refTargets: [{ name: "nested-ref", oid: nested.oid, type: "tag" }],
    });
    const screen = await renderGraph(reader);
    await expect
      .element(screen.getByRole("row", { name: /^Commit 2,/ }))
      .not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Expand merge Commit 0" }).click();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 2,/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "false");
    await expect
      .element(screen.getByText("nested-ref"))
      .not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Expand merge Commit 2" }).click();
    await screen.getByRole("row", { name: /^Commit 4,/ }).click();
    await expect.element(screen.getByText("nested-ref")).toBeVisible();
    await screen
      .getByRole("button", { name: "Collapse merge Commit 0" })
      .click();
    await expect
      .element(screen.getByRole("row", { name: /^Commit 4,/ }))
      .not.toBeInTheDocument();
    expect(
      screen
        .getByRole("grid")
        .getByRole("row")
        .all()
        .filter((row) => row.element().hasAttribute("aria-rowindex"))
        .every(
          (row) => row.element().getAttribute("aria-selected") === "false",
        ),
    ).toBe(true);
    await userEvent.keyboard("{ArrowRight}");
    await expect
      .element(screen.getByRole("row", { name: /^Commit 4,/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Collapse merge Commit 2" }))
      .toHaveAttribute("aria-expanded", "true");
  });

  it("does not reload history when merge keyboard expansion is unchanged", async () => {
    const reader = historyReader({ commits: mergeHistory(), status: "ready" });
    const screen = await renderGraph(reader);
    await screen.getByRole("row", { name: /^Commit 0,/ }).click();
    const rowReads = () =>
      reader.asked.filter((query) => query._tag === "Rows").length;
    const initialReads = rowReads();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(rowReads()).toBe(initialReads);

    await userEvent.keyboard("{ArrowRight}");
    await expect
      .element(screen.getByRole("row", { name: /^Commit 2,/ }))
      .toBeVisible();
    const expandedReads = rowReads();
    expect(expandedReads).toBe(initialReads + 1);
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(rowReads()).toBe(expandedReads);
  });

  it("keeps scope-owned side lines visible without a redundant collapse control", async () => {
    const commits = mergeHistory();
    const reader = historyReader({ commits, status: "ready" });
    const screen = await renderGraph(reader, [
      { name: "main", oid: "0".repeat(40), type: "branch" },
      { name: "feature", oid: "2".padStart(40, "0"), type: "branch" },
    ]);
    await expect
      .element(screen.getByRole("row", { name: /^Commit 2,/ }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Expand merge Commit 0" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Expand merge Commit 2" }))
      .toBeVisible();
  });

  it("switches ordering locally while retaining selection and showing immediate feedback", async () => {
    const reader = historyReader({ commits: history(3), status: "ready" });
    const screen = await renderGraph(reader);
    const selected = screen.getByRole("row", { name: /^Commit 1,/ });
    await selected.click();
    const release = Promise.withResolvers<void>();
    reader.hold = release.promise;
    flushSync(() =>
      saveRepositoryHistoryOrder(
        {
          environmentId: "test-environment",
          repositoryId: "test-logical-repository",
        },
        "chronological",
      ),
    );
    await expect
      .element(screen.getByRole("grid"))
      .toHaveAttribute("aria-busy", "true");
    expect(lastRows(reader.asked)?.scope.order).toBe("chronological");
    reader.hold = undefined;
    release.resolve();
    await expect.element(selected).toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByRole("grid"))
      .toHaveAttribute("aria-busy", "false");
  });

  it.each([7, 20 * 26 + 7])(
    "keeps the selected row and viewport anchored from scroll offset %i",
    async (scrollTop) => {
      const commits = history(100);
      const reader = historyReader({ commits, status: "ready" });
      const screen = await renderGraph(reader);
      const grid = screen.getByRole("grid", { name: "Commit history" });
      await expect
        .element(grid.getByRole("row", { name: /^Commit 0,/ }))
        .toBeVisible();
      grid.element().scrollTop = scrollTop;
      grid.element().dispatchEvent(new Event("scroll"));
      const selectedIndex = Math.floor(scrollTop / 26) + 2;
      const selected = grid.getByRole("row", {
        name: new RegExp(`^Commit ${selectedIndex},`),
      });
      await expect.element(selected).toBeVisible();
      await selected.click();
      const release = Promise.withResolvers<void>();
      reader.hold = release.promise;

      await screen.rerender(
        <div style={{ height: 520, width: 900 }}>
          <CommitGraphFixture
            reader={reader}
            roots={[
              { name: "main", oid: "e".repeat(40), type: "branch" as const },
            ]}
          />
        </div>,
      );

      await expect.element(selected).toHaveAttribute("aria-selected", "true");
      expect(grid.element().scrollTop).toBe(scrollTop);
      reader.hold = undefined;
      flushSync(() => {
        reader.replace([
          {
            ...(commits[0] as RepositoryCommit),
            oid: "e".repeat(40),
            parents: [historyOid(0)],
            subject: "New tip",
          },
          ...commits,
        ]);
        release.resolve();
      });
      await expect
        .element(
          grid.getByRole("row", {
            name: new RegExp(`^Commit ${selectedIndex},`),
          }),
        )
        .toHaveAttribute("aria-selected", "true");
      await expect.poll(() => grid.element().scrollTop).toBe(scrollTop + 26);
    },
  );

  it("keeps stale history visible and offers a retry", async () => {
    const reader = historyReader({ commits: history(2), status: "ready" });
    reader.publish({ synchronization: "stale" });
    const screen = await renderGraph(reader);

    await expect
      .element(screen.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Refresh history" }).click();
    expect(reader.synchronizations()).toBe(1);
  });
});

function lastRows(asked: readonly HistoryQuery[]) {
  return asked.findLast(
    (query): query is Extract<HistoryQuery, { _tag: "Rows" }> =>
      query._tag === "Rows",
  );
}

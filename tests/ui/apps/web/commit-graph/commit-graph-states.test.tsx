import { flushSync } from "react-dom";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  CommitGraphFixture,
  history,
  historyOid,
  historyReader,
  renderGraph,
} from "#tests-support/commit-graph-fixture.tsx";
import { render } from "#tests-support/render.tsx";
import { graphRowHeight } from "#web/features/commit-graph/layout/graph-geometry.ts";
import { historyRefKey } from "#web/features/commit-graph/scope/history-scope.ts";

describe("commit graph states", () => {
  beforeEach(async () => {
    await page.viewport(1280, 720);
  });
  it.each([
    [1280, 720],
    [3440, 1440],
  ])(
    "keeps wide lanes and reachable metadata inside the %i by %i workspace",
    async (width, height) => {
      await page.viewport(width, height);
      const commits = history(129).map((commit, index) => ({
        ...commit,
        parents:
          index === 128 ? [] : [historyOid(index < 64 ? index + 64 : 128)],
      }));
      const roots = commits.slice(0, 64).map((commit, index) => ({
        name: `branch-${index}`,
        oid: commit.oid,
        type: "branch" as const,
      }));
      const reader = historyReader({ commits, status: "ready" });
      const screen = await render(
        <div style={{ height: height - 16, width: width - 312 }}>
          <CommitGraphFixture reader={reader} roots={roots} />
        </div>,
      );
      const grid = screen.getByRole("grid");
      await expect
        .element(grid.getByRole("row", { name: /^Commit 0,/ }))
        .toBeVisible();
      const element = grid.element();
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      if (width === 1280)
        expect(element.scrollWidth).toBeGreaterThan(element.clientWidth);
      else expect(element.scrollWidth).toBe(element.clientWidth);
      element.scrollLeft = element.scrollWidth;
      element.dispatchEvent(new Event("scroll"));
      const date = grid
        .getByRole("row", { name: /^Commit 0,/ })
        .getByRole("gridcell", { name: /^Commit date / });
      await expect.element(date).toBeVisible();
      element.focus();
      await userEvent.keyboard("{ArrowDown}");
      await expect
        .element(grid.getByRole("row", { name: /^Commit 1,/ }))
        .toHaveAttribute("aria-selected", "true");
      await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
      await expect
        .element(grid.getByRole("row", { name: /^Commit 1,/ }))
        .toHaveAttribute("aria-selected", "true");
      await expect
        .element(grid.getByRole("row", { name: /^Commit 2,/ }))
        .toHaveAttribute("aria-selected", "true");
      expect(
        element.querySelectorAll("tr[aria-rowindex]").length,
      ).toBeLessThanOrEqual(
        Math.ceil(element.clientHeight / graphRowHeight) + 13,
      );
    },
  );

  it("shows the editable scope and labels at their visible commit targets", async () => {
    const commits = history(3);
    const first = commits[0];
    if (first === undefined) throw new Error("Commit fixture is missing");
    const reader = historyReader({ commits, status: "ready" });
    reader.publish({
      refTargets: [
        { name: "main", oid: first.oid, type: "branch" },
        {
          name: "origin/main",
          oid: first.oid,
          type: "remote-branch",
        },
        { name: "hidden", oid: "e".repeat(40), type: "tag" },
        { name: "HEAD", oid: first.oid, type: "head" },
      ],
    });
    const remove = vi.fn();
    const reset = vi.fn();
    const selection = { _tag: "LocalBranch", name: "main" } as const;
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          reader={reader}
          roots={[{ name: "main", oid: first.oid, type: "branch" }]}
          historyScope={{
            scope: { _tag: "Custom", selections: [selection] },
            selections: [selection],
            removableRefKeys: new Set([historyRefKey(selection)]),
            toggleRef: remove,
            reset,
          }}
        />
      </div>,
    );

    await expect
      .element(screen.getByRole("group", { name: "Custom history scope" }))
      .toBeVisible();
    const firstCommit = screen.getByRole("row", { name: /^Commit 0,/ });
    await expect
      .element(firstCommit.getByText("main", { exact: true }))
      .toBeVisible();
    expect(
      firstCommit.getByText("origin/main", { exact: true }).all(),
    ).toHaveLength(0);
    await expect.element(screen.getByText("hidden")).not.toBeInTheDocument();

    const removePill = screen.getByRole("button", {
      name: "Hide main from graph",
    });
    const name = screen
      .getByRole("group", { name: "Custom history scope" })
      .getByText("main", { exact: true });
    expect(
      removePill.element().getBoundingClientRect().left,
    ).toBeGreaterThanOrEqual(name.element().getBoundingClientRect().right);
    removePill.element().focus();
    await userEvent.keyboard("{Enter}");
    expect(remove).toHaveBeenCalledWith(selection);
    const grid = screen.getByRole("grid");
    await expect.element(grid).toHaveFocus();
    const resetButton = screen.getByRole("button", {
      name: "Show current branch",
      exact: true,
    });
    (resetButton.element() as HTMLButtonElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(reset).toHaveBeenCalledOnce();
    await expect.element(grid).toHaveFocus();
    await screen.getByRole("button", { name: "Show all branches" }).click();
    expect(remove).toHaveBeenLastCalledWith({ _tag: "AllBranches" });
  });

  it("offers no removal for a filter that would come straight back", async () => {
    const reader = historyReader({ commits: history(3), status: "ready" });
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          reader={reader}
          roots={[{ name: "main", oid: historyOid(0), type: "branch" }]}
          historyScope={{
            scope: {
              _tag: "Custom",
              selections: [{ _tag: "LocalBranch", name: "main" }],
            },
            selections: [{ _tag: "LocalBranch", name: "main" }],
          }}
        />
      </div>,
    );
    const strip = screen.getByRole("group", {
      name: "Custom history scope",
    });

    await expect
      .element(strip.getByText("main", { exact: true }))
      .toBeVisible();
    await expect
      .element(strip.getByRole("button", { name: "Hide main from graph" }))
      .not.toBeInTheDocument();
  });

  it("keeps many filters on one line that scrolls sideways", async () => {
    const commits = history(3);
    const reader = historyReader({ commits, status: "ready" });
    const selections = Array.from(
      { length: 40 },
      (_, index) =>
        ({ _tag: "LocalBranch", name: `feature/branch-${index}` }) as const,
    );
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          reader={reader}
          roots={[{ name: "main", oid: commits[0]?.oid ?? "", type: "branch" }]}
          historyScope={{
            scope: { _tag: "Custom", selections },
            selections,
            reset: vi.fn(),
          }}
        />
      </div>,
    );
    const strip = screen.getByRole("group", { name: "Custom history scope" });
    const filters = strip.getByRole("region", { name: "Shown in history" });
    const last = strip
      .getByText("feature/branch-39", { exact: true })
      .element();
    const reset = screen.getByRole("button", { name: "Show current branch" });
    await expect.element(reset).toBeVisible();

    expect(strip.element().getBoundingClientRect().height).toBeLessThanOrEqual(
      40,
    );
    expect(last.getBoundingClientRect().left).toBeGreaterThan(
      filters.element().getBoundingClientRect().right,
    );

    filters.element().focus();
    await userEvent.keyboard("{End}");
    await expect
      .poll(() => last.getBoundingClientRect().right)
      .toBeLessThanOrEqual(filters.element().getBoundingClientRect().right);
    expect(reset.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(
      filters.element().getBoundingClientRect().right,
    );
    await strip.getByRole("button", { name: "Scroll left" }).click();
    await expect
      .poll(() => last.getBoundingClientRect().left)
      .toBeGreaterThan(filters.element().getBoundingClientRect().right);
  });

  it("tells the keyboard cursor apart from the hovered row", async () => {
    const screen = await renderGraph(
      historyReader({ commits: history(8), status: "ready" }),
    );
    const row = (index: number) =>
      screen.getByRole("row", { name: new RegExp(`^Commit ${index},`) });
    await row(1).click();
    await userEvent.keyboard("{Control>}{ArrowDown}{/Control}");
    await expect.element(row(2)).toHaveAttribute("data-active", "true");
    await row(4).hover();
    const backgrounds = [2, 4, 6].map(
      (index) => getComputedStyle(row(index).element()).backgroundColor,
    );
    expect(new Set(backgrounds).size).toBe(3);
  });

  it("renders 100 connected commits with bounded semantic rows and selection", async () => {
    const commits = history(100);
    const reader = historyReader({ commits, status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid", { name: "Commit history" });

    await expect.element(grid).toHaveAttribute("aria-rowcount", "101");
    await expect
      .element(grid.getByRole("row", { name: /Commit 0/ }))
      .toBeVisible();
    expect(grid.getByRole("row").all().length).toBeLessThan(40);
    expect(grid.getByRole("rowgroup").all()).toHaveLength(2);
    expect(document.querySelector("canvas")).not.toBeNull();

    const second = grid.getByRole("row", { name: /^Commit 1,/ });
    await second.click();
    await expect.element(second).toHaveAttribute("aria-selected", "true");
    grid.element().focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 2,/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("shows loading, empty, and failure states without hiding retry", async () => {
    const answered = Promise.withResolvers<void>();
    const reader = historyReader({
      commits: [],
      pending: answered.promise,
      status: "loading",
    });
    const screen = await renderGraph(reader);

    await expect
      .element(screen.getByRole("status", { name: "Loading commit history" }))
      .toBeVisible();
    flushSync(() =>
      reader.publish({ status: "error", failure: { _tag: "Unavailable" } }),
    );
    await expect
      .element(screen.getByRole("alert"))
      .toMatchTextContent("History unavailable");

    await screen.getByRole("button", { name: "Retry" }).click();
    expect(reader.synchronizations()).toBe(1);
    flushSync(() => reader.publish({ status: "empty" }));
    answered.resolve();
    await expect
      .element(screen.getByRole("status", { name: "Empty commit history" }))
      .toHaveTextContent("No commits");
  });

  it("offers to download a cleared history again instead of calling the history empty", async () => {
    const reader = historyReader({ commits: [], status: "empty" });
    await renderGraph(reader);
    flushSync(() => reader.publish({ synchronization: "paused" }));

    await expect.element(page.getByText("History cleared")).toBeVisible();
    await expect
      .element(page.getByRole("status", { name: "Empty commit history" }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Download again" }).click();

    expect(reader.asked).toContainEqual({ _tag: "Storage", action: "rebuild" });
  });

  it("shows an unborn repository", async () => {
    const reader = historyReader({ commits: [], status: "empty" });
    await renderGraph(reader, []);

    await expect
      .element(page.getByRole("status", { name: "Empty commit history" }))
      .toHaveTextContent("No commits");
  });

  it("keeps loading while the shown branch has not arrived", async () => {
    const reader = historyReader({ commits: [], status: "ready" });
    await renderGraph(reader);
    flushSync(() => reader.publish({ synchronization: "syncing" }));

    await expect
      .element(page.getByRole("status", { name: "Loading commit history" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("status", { name: "Empty commit history" }))
      .not.toBeInTheDocument();
  });

  it("starts loading before the reader is available", async () => {
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture reader={undefined} roots={undefined} />
      </div>,
    );

    await expect
      .element(screen.getByRole("status", { name: "Loading commit history" }))
      .toBeVisible();
    await expect
      .element(screen.getByText("No commits"))
      .not.toBeInTheDocument();
  });

  it("removes the previous repository rows before a replacement fails", async () => {
    const first = historyReader({ commits: history(2), status: "ready" });
    const screen = await renderGraph(first);
    await expect
      .element(screen.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    const second = historyReader({
      commits: [],
      pending: new Promise(() => {}),
      status: "loading",
    });

    await screen.rerender(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          reader={second}
          roots={[
            { name: "main", oid: "e".repeat(40), type: "branch" as const },
          ]}
        />
      </div>,
    );
    flushSync(() =>
      second.publish({ status: "error", failure: { _tag: "Unavailable" } }),
    );

    await expect
      .element(screen.getByRole("alert"))
      .toMatchTextContent("History unavailable");
    await expect
      .element(screen.getByRole("row", { name: /^Commit 0,/ }))
      .not.toBeInTheDocument();
  });
});

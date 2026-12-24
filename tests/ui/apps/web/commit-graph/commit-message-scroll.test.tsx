import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  history,
  historyOid,
  historyReader,
  mergeHistory,
  renderGraph,
} from "#tests-support/commit-graph-fixture.tsx";

describe("commit message scrolling", () => {
  it("shortens a long subject so that the labels after it stay in view", async () => {
    const subject = "A long commit message ".repeat(20);
    const reader = historyReader({
      commits: history(2).map((commit) => ({ ...commit, subject })),
      status: "ready",
    });
    reader.publish({
      refTargets: [{ name: "release", oid: historyOid(1), type: "branch" }],
    });
    const screen = await renderGraph(reader);
    const row = screen.getByRole("row", { name: /refs release$/ });
    const message = row.getByRole("region").element().getBoundingClientRect();
    await expect.element(row.getByText("release")).toBeVisible();
    expect(
      row.getByText("release").element().getBoundingClientRect().right,
    ).toBeLessThanOrEqual(message.right);
    await expect
      .element(row.getByRole("button", { name: "Scroll message right" }))
      .not.toBeInTheDocument();
  });

  it("reveals every ref without moving the graph, other messages, or metadata", async () => {
    const subject = "A long commit message ".repeat(20);
    const commits = mergeHistory().map((commit, index) =>
      index === 0
        ? { ...commit, subject, parents: [historyOid(1), historyOid(2)] }
        : commit,
    );
    const reader = historyReader({ commits, status: "ready" });
    reader.publish({
      refTargets: [
        { name: "main", oid: historyOid(0), type: "branch" },
        { name: "v1", oid: historyOid(0), type: "tag" },
        { name: "stable", oid: historyOid(0), type: "tag" },
        {
          name: `a-tag-${"with-a-long-name-".repeat(6)}`,
          oid: historyOid(0),
          type: "tag",
        },
        { name: "last-ref", oid: historyOid(0), type: "tag" },
      ],
    });
    const screen = await renderGraph(reader);
    const row = screen.getByRole("row", { name: /^A long commit message/ });
    const message = row.getByRole("region", {
      name: `Commit message ${subject}`,
    });
    await expect.element(message).toBeVisible();
    const graph = row.getByRole("button", { name: /^Expand merge/ }).element();
    const author = row.getByRole("gridcell", { name: /^Author / }).element();
    const neighbor = screen.getByRole("row", { name: /^Commit 1,/ }).element();
    const text = row.getByText(subject, { exact: true }).element();
    const before = [graph, author, neighbor, text].map(
      (node) => node.getBoundingClientRect().left,
    );
    const grid = screen.getByRole("grid").element();
    grid.focus();
    await userEvent.keyboard("{Home}{Tab}");
    expect(grid.contains(document.activeElement)).toBe(false);
    grid.focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(row).toHaveAttribute("aria-expanded", "true");
    const last = row.getByText("last-ref").element();
    const pressRight = async () => {
      await userEvent.keyboard("{ArrowRight}");
      return last.getBoundingClientRect().right;
    };
    await expect
      .poll(pressRight)
      .toBeLessThanOrEqual(message.element().getBoundingClientRect().right);
    expect(getComputedStyle(message.element()).scrollbarWidth).toBe("none");
    expect(
      [graph, author, neighbor].map(
        (node) => node.getBoundingClientRect().left,
      ),
    ).toEqual(before.slice(0, 3));
    expect(text.getBoundingClientRect().left).toBeLessThan(before[3] ?? 0);
    expect(grid.scrollLeft).toBe(0);
    await expect
      .poll(async () => {
        await userEvent.keyboard("{ArrowLeft}");
        return row.element().getAttribute("aria-expanded");
      })
      .toBe("false");
    expect(message.element().scrollLeft).toBe(0);
    message.element().dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 120,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect.poll(() => message.element().scrollLeft).toBeGreaterThan(0);
    await expect.element(row).toHaveAttribute("aria-expanded", "false");
  });
});

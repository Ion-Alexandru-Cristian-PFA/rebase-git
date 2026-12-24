import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { commitInspection } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { CommitMetadata } from "#web/features/commit-inspection/commit-metadata.tsx";
import { RepositoryFilesystem } from "#web/features/file-paths/path-actions.ts";

const details = commitInspection({
  message: "Refresh history\n\nKeep the cache fresh.",
  committer: {
    name: "Jamie",
    email: "jamie@example.test",
    date: "2026-09-15T11:00:00Z",
  },
});
const idle = { signature: undefined, onOpenCommit: () => {} };
const body =
  "First paragraph.\n\nSecond paragraph with the reason for this change.\n\nFinal paragraph with implementation details.";

afterEach(() => vi.restoreAllMocks());

describe("commit metadata", () => {
  it("copies the full SHA from its short label using the keyboard", async () => {
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    const screen = await render(<CommitMetadata {...idle} details={details} />);
    const copy = screen.getByRole("button", { name: `Copy ${details.oid}` });
    await expect.element(copy).toHaveTextContent(details.oid.slice(0, 8));
    (copy.element() as HTMLButtonElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => write).toHaveBeenCalledWith(details.oid);
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(`Copied ${details.oid}`);
  });

  it("shows the first paragraph until expanded, collapses it, and resets for another commit", async () => {
    const info = { ...details, message: `Refresh history\n\n${body}` };
    const screen = await render(
      <div style={{ width: 400 }}>
        <CommitMetadata {...idle} key={info.oid} details={info} />
      </div>,
    );
    const more = screen.getByRole("button", { name: "More", exact: true });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(screen.getByText("First paragraph.", { exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByText("Second paragraph", { exact: false }))
      .not.toBeInTheDocument();
    await more.click();
    await expect
      .element(screen.getByRole("button", { name: "Less", exact: true }))
      .toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText(body, { exact: true })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await more.click();
    await screen.rerender(
      <div style={{ width: 400 }}>
        <CommitMetadata
          {...idle}
          key="next"
          details={{ ...info, oid: "b".repeat(40) }}
        />
      </div>,
    );
    await expect
      .element(screen.getByRole("button", { name: "More", exact: true }))
      .toHaveAttribute("aria-expanded", "false");
  });

  it("scrolls the whole header instead of cutting a long message off inside it", async () => {
    const lines = Array.from({ length: 40 }, (_, index) => `- point ${index}`);
    const screen = await render(
      <div className="flex flex-col" style={{ height: 300, width: 400 }}>
        <CommitMetadata
          {...idle}
          details={{
            ...details,
            message: ["Refresh history", "", ...lines, "", "Fixes: #42"].join(
              "\n",
            ),
          }}
        />
      </div>,
    );
    await screen.getByRole("button", { name: "More", exact: true }).click();
    const text = screen.getByText("Fixes: #42", { exact: false }).element();

    expect(text.scrollHeight).toBe(text.clientHeight);
    const header = screen.getByRole("banner").element();
    header.scrollTop = header.scrollHeight;
    expect(text.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      header.getBoundingClientRect().bottom,
    );
  });

  it("names the commit date when it differs from the author date", async () => {
    const screen = await render(
      <CommitMetadata
        {...idle}
        details={{
          ...details,
          author: { ...details.author, date: "2026-01-05T12:00:00Z" },
          committer: { ...details.committer, date: "2026-12-23T12:00:00Z" },
        }}
      />,
    );
    const committed = screen.getByText(/^Committed/);
    await expect.element(committed).toMatchTextContent(/23/);
    await expect.element(committed).toMatchTextContent(/by Jamie$/);

    await screen.rerender(
      <CommitMetadata
        {...idle}
        details={{ ...details, committer: details.author }}
      />,
    );
    await expect.element(committed).not.toBeInTheDocument();
  });

  it("shows the parents with the time, and the emails once expanded", async () => {
    const onOpenCommit = vi.fn();
    const base = "b".repeat(40);
    const merged = "c".repeat(40);
    const screen = await render(
      <CommitMetadata
        {...idle}
        onOpenCommit={onOpenCommit}
        details={{ ...details, parents: [base, merged] }}
      />,
    );
    await expect
      .element(screen.getByText(/^Merged/))
      .toHaveTextContent("Merged cccccccc into bbbbbbbb");
    await expect
      .element(screen.getByText(/2026/).first())
      .toMatchTextContent(/\d:\d\d/);
    await expect
      .element(screen.getByText(/alex@example.test/))
      .not.toBeInTheDocument();

    await screen.getByRole("button", { name: "Open commit bbbbbbbb" }).click();
    expect(onOpenCommit).toHaveBeenCalledExactlyOnceWith(base);
    await screen.getByRole("button", { name: "More" }).click();

    await expect
      .element(screen.getByText("Alex <alex@example.test>", { exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByText(/by Jamie <jamie@example.test>$/))
      .toBeVisible();
  });

  it("links web addresses and the commits it knows in the message", async () => {
    const onOpenCommit = vi.fn();
    const reverted = "d".repeat(40);
    const screen = await render(
      <CommitMetadata
        {...idle}
        onOpenCommit={onOpenCommit}
        details={{
          ...details,
          message:
            "Revert ddddddd\n\nSee (https://example.test/SHOP-130), https://example.test/a_(b). Not deadbeef or javascript:alert(1).",
          mentions: [{ text: "ddddddd", oid: reverted }],
        }}
      />,
    );
    const links = screen.getByRole("link").elements() as HTMLAnchorElement[];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://example.test/SHOP-130",
      "https://example.test/a_(b)",
    ]);
    await expect
      .element(screen.getByRole("button", { name: /^Open commit/ }))
      .toHaveTextContent("ddddddd");

    await screen.getByRole("button", { name: "Open commit ddddddd" }).click();

    expect(onOpenCommit).toHaveBeenCalledExactlyOnceWith(reverted);
  });

  it("links only the addresses the desktop app opens", async () => {
    const pullRequest = "https://github.com/octo/rebase/pull/7";
    const screen = await render(
      <RepositoryFilesystem value={{ revealRepository: async () => {} }}>
        <CommitMetadata
          {...idle}
          details={{
            ...details,
            message: `Retry\n\nhttps://example.test/SHOP-130 ${pullRequest}`,
          }}
        />
      </RepositoryFilesystem>,
    );

    await expect
      .element(screen.getByRole("link"))
      .toHaveAttribute("href", pullRequest);
  });

  it("joins hard-wrapped lines and keeps Markdown blocks on their own lines", async () => {
    const screen = await render(
      <div style={{ width: 400 }}>
        <CommitMetadata
          {...idle}
          details={{
            ...details,
            message: [
              "Refresh history",
              "",
              "The cache went stale",
              "after a fetch reported in",
              "#123.",
              "",
              "    at refresh (cache.ts:1)",
              "    at fetch (fetch.ts:2)",
              "",
              "## Changes",
              "- Refresh on fetch",
              "- Keep the",
              "selection",
              "| Before | After |",
              "Table note",
              "```",
              "first",
              "",
              "second",
              "third",
              "```",
              "",
              "Fixes: #123",
              "Co-authored-by: Jamie <jamie@example.test>",
            ].join("\n"),
          }}
        />
      </div>,
    );
    await screen.getByRole("button", { name: "More", exact: true }).click();
    await expect
      .poll(
        () =>
          screen.getByText("The cache went stale", { exact: false }).element()
            .textContent,
      )
      .toBe(
        [
          "The cache went stale after a fetch reported in #123.",
          "",
          "    at refresh (cache.ts:1)",
          "    at fetch (fetch.ts:2)",
          "",
          "## Changes",
          "- Refresh on fetch",
          "- Keep the selection",
          "| Before | After |",
          "Table note",
          "```",
          "first",
          "",
          "second",
          "third",
          "```",
          "",
          "Fixes: #123",
          "Co-authored-by: Jamie <jamie@example.test>",
        ].join("\n"),
      );
  });
});

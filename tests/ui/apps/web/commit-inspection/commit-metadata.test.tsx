import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { PullRequestsApi } from "#contracts/pull-requests/pull-requests.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import {
  commitInspection,
  pullRequest,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { CommitMetadata } from "#web/features/commit-inspection/commit-metadata.tsx";
import { RepositoryFilesystem } from "#web/features/file-paths/path-actions.ts";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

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

  it("opens on the words a message search found", async () => {
    const filler = Array.from({ length: 40 }, (_, line) => `Point ${line}.`);
    const info = {
      ...details,
      message: `Refresh history\n\n${filler.join("\n\n")}\n\nNever lose\nWork again.`,
    };
    const metadata = (text: string) => (
      <div className="flex flex-col" style={{ width: 400, height: 300 }}>
        <CommitMetadata
          {...idle}
          details={info}
          match={{ _tag: "Message", text }}
        />
      </div>
    );
    const screen = await render(metadata("work again"));
    const found = () => [...(CSS.highlights.get("message-match") ?? [])];
    await expect.poll(() => found().map(String)).toEqual(["Work again"]);
    const header = screen.getByRole("heading").element().parentElement;
    const place = (found()[0] as Range).getBoundingClientRect();
    expect(place.bottom).toBeLessThanOrEqual(
      header?.getBoundingClientRect().bottom ?? 0,
    );
    await screen.getByRole("button", { name: "Details", exact: true }).click();
    expect(found()).toEqual([]);
    await screen.rerender(metadata("Never lose"));
    await expect.poll(() => found().map(String)).toEqual(["Never lose"]);
  });

  it("shows the message only once expanded, collapses it, and resets for another commit", async () => {
    const info = { ...details, message: `Refresh history\n\n${body}` };
    const screen = await render(
      <div style={{ width: 400 }}>
        <CommitMetadata {...idle} key={info.oid} details={info} />
      </div>,
    );
    const more = screen.getByRole("button", { name: "Details", exact: true });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(screen.getByText("First paragraph", { exact: false }))
      .not.toBeInTheDocument();
    await more.click();
    await expect
      .element(screen.getByRole("button", { name: "Details", exact: true }))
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
      .element(screen.getByRole("button", { name: "Details", exact: true }))
      .toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the title and its button in place while a long message scrolls", async () => {
    const lines = Array.from({ length: 40 }, (_, index) => `- point ${index}`);
    const screen = await render(
      <div className="flex flex-col" style={{ height: 300, width: 900 }}>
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
    await screen.getByRole("button", { name: "Details", exact: true }).click();
    const text = screen.getByText("Fixes: #42", { exact: false }).element();
    const scroller = text.parentElement as HTMLElement;
    const header = screen.getByRole("banner").element();

    scroller.scrollTop = scroller.scrollHeight;

    expect(scroller.scrollTop).toBeGreaterThan(0);
    expect(text.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      header.getBoundingClientRect().bottom,
    );
    expect(header.scrollHeight).toBe(header.clientHeight);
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

  it("shows the time, and the parents and emails once expanded", async () => {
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
      .element(screen.getByText(/2026/).first())
      .toMatchTextContent(/\d:\d\d/);
    await expect
      .element(screen.getByText(/alex@example.test/))
      .not.toBeInTheDocument();

    await screen.getByRole("button", { name: "Details", exact: true }).click();
    await expect
      .element(screen.getByText(/^Merged/))
      .toHaveTextContent("Merged cccccccc into bbbbbbbb");
    await screen.getByRole("button", { name: "Open commit bbbbbbbb" }).click();
    expect(onOpenCommit).toHaveBeenCalledExactlyOnceWith(base);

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
    await screen.getByRole("button", { name: "Details", exact: true }).click();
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

  it("links pull request numbers when the repository's host is known", async () => {
    const screen = await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <CommitMetadata
          {...idle}
          details={{ ...details, message: "Retry twice (#1039)" }}
        />
      </RepositoryScopeProvider>,
      {
        environment: {
          requests: fakeRequests(
            respond(PullRequestsApi.list, async () => ({
              kind: "PullRequest" as const,
              branches: [
                {
                  branch: "feature",
                  pullRequests: [pullRequest(7)],
                },
              ],
            })),
          ),
        },
      },
    );

    await expect
      .element(screen.getByRole("link", { name: "#1039" }))
      .toHaveAttribute("href", "https://github.com/octo/rebase/pull/1039");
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
    await screen.getByRole("button", { name: "Details", exact: true }).click();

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
    await screen.getByRole("button", { name: "Details", exact: true }).click();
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

import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  CommitGraphFixture,
  history,
  historyOid,
  historyReader,
  mergeHistory,
  renderGraph,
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
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import {
  type RepositoryScope,
  RepositoryScopeProvider,
} from "#web/platform/query/repository-scope.tsx";

describe("commit graph commands", () => {
  it("reveals a hidden result from cached search", async () => {
    const commits = mergeHistory();
    const reader = historyReader({ commits, status: "ready" });
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toBeVisible();
    const search = screen.getByRole("searchbox", { name: "Search history" });
    await search.fill("Commit 3");
    await screen.getByRole("button", { name: /^Commit 3 Alex/ }).click();
    await expect
      .element(grid.getByRole("row", { name: /^Commit 3,/ }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-expanded", "true");
  });

  it("offers creating refs at the commit on a writable connection", async () => {
    const reader = historyReader({ commits: history(2), status: "ready" });
    const screen = await render(
      <ScopedGraph reader={reader} scope={repositoryScope()} />,
    );
    await screen
      .getByRole("grid")
      .getByRole("row", { name: /^Commit 1,/ })
      .click({ button: "right" });
    await expect
      .element(screen.getByRole("menu"))
      .toHaveTextContent(
        "Open detailsEnterCreate branch here…Create worktree here…Create tag here…Copy",
      );
    await userEvent.keyboard("{Escape}");

    await screen.rerender(
      <ScopedGraph
        reader={reader}
        scope={repositoryScope({ writable: false })}
      />,
    );
    await screen
      .getByRole("grid")
      .getByRole("row", { name: /^Commit 1,/ })
      .click({ button: "right" });
    await expect
      .element(screen.getByRole("menu"))
      .toHaveTextContent("Open detailsEnterCopy");
    await expect
      .element(screen.getByRole("menuitem", { name: "Create tag here…" }))
      .not.toBeInTheDocument();
  });

  it("marks the checked out commit and offers to check out any other", async () => {
    const reader = historyReader({ commits: history(3), status: "ready" });
    const screen = await render(
      <ScopedGraph reader={reader} scope={repositoryScope()} />,
      {
        environment: {
          requests: fakeRequests(
            idleOperation,
            respond(RepositoryRefsApi.read, async () =>
              repositoryRefs({
                worktrees: [
                  {
                    path: mainPath,
                    main: true,
                    head: { commit: historyOid(1) },
                  },
                ],
              }),
            ),
          ),
        },
      },
    );
    const grid = screen.getByRole("grid");
    const checkedOut = grid.getByRole("row", { name: /^Commit 1,/ });
    await expect.element(checkedOut).toHaveAttribute("aria-current", "true");
    await expect.element(checkedOut.getByText("HEAD")).toBeVisible();
    await checkedOut.click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Open details" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("menuitem", { name: "Checkout commit" }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    const intents = vi.fn();
    const stop = refIntents.listen(intents);
    await grid
      .getByRole("row", { name: /^Commit 2,/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Checkout commit" }).click();
    stop();
    expect(intents).toHaveBeenCalledExactlyOnceWith({
      _tag: "Checkout",
      target: { _tag: "Commit", oid: historyOid(2) },
    });
  });

  it("selects the commit when one of its labels is clicked", async () => {
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const reader = historyReader({ commits: history(3), status: "ready" });
    reader.publish({
      refTargets: [{ name: "side", oid: historyOid(1), type: "branch" }],
    });
    const screen = await renderGraph(reader);
    const row = screen.getByRole("row", { name: /^Commit 1,/ });
    await row.getByText("side").click();
    await expect.element(row).toHaveAttribute("aria-selected", "true");
    expect(copy).not.toHaveBeenCalled();
    copy.mockRestore();
  });

  it("offers only what works on the whole selection when several commits are selected", async () => {
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const reader = historyReader({ commits: history(4), status: "ready" });
    const screen = await render(
      <ScopedGraph reader={reader} scope={repositoryScope()} />,
    );
    const grid = screen.getByRole("grid");
    await grid.getByRole("row", { name: /^Commit 0,/ }).click();
    await userEvent.keyboard("{Shift>}");
    await grid.getByRole("row", { name: /^Commit 2,/ }).click();
    await userEvent.keyboard("{/Shift}");
    await grid
      .getByRole("row", { name: /^Commit 1,/ })
      .click({ button: "right" });
    await expect
      .element(screen.getByRole("menu"))
      .toMatchTextContent(/^Copy 3 SHAs(Ctrl\+C|⌘C)$/);
    await screen.getByRole("menuitem", { name: /^Copy 3 SHAs/ }).click();
    await expect
      .poll(() => copy)
      .toHaveBeenCalledWith([0, 1, 2].map(historyOid).join("\n"));
    copy.mockRestore();
  });

  it("copies the selected SHAs in graph order with Ctrl+C", async () => {
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const screen = await renderGraph(
      historyReader({ commits: history(4), status: "ready" }),
    );
    const grid = screen.getByRole("grid");
    await grid.getByRole("row", { name: /^Commit 3,/ }).click();
    await userEvent.keyboard("{Control>}");
    await grid.getByRole("row", { name: /^Commit 1,/ }).click();
    await userEvent.keyboard("{/Control}{Control>}c{/Control}");

    await expect
      .element(screen.getByRole("status").filter({ hasText: "Copied 2 SHAs" }))
      .toBeInTheDocument();
    expect(
      grid.getByRole("row", { name: /^Commit 1,/ }).element().textContent,
    ).toContain("Copied");
    expect(copy).toHaveBeenLastCalledWith(`${historyOid(1)}\n${historyOid(3)}`);
    copy.mockRestore();
  });

  it("leaves out opening details that are already shown", async () => {
    const screen = await render(
      <div style={{ height: 520, width: 900 }}>
        <CommitGraphFixture
          reader={historyReader({ commits: history(2), status: "ready" })}
          repositoryName="rebase-test"
          roots={[{ name: "main", oid: historyOid(0), type: "branch" }]}
          shownDetails={historyOid(1)}
        />
      </div>,
    );
    const details = screen.getByRole("menuitem", { name: "Open details" });
    const openMenu = (index: number) =>
      screen
        .getByRole("row", { name: new RegExp(`^Commit ${index},`) })
        .click({ button: "right" });

    await openMenu(1);
    await expect
      .element(screen.getByRole("menuitem", { name: "Copy" }))
      .toBeVisible();
    await expect.element(details).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await openMenu(0);
    await expect.element(details).toBeVisible();
  });

  it("explains missing commit metadata and needs read access for details", async () => {
    const reader = historyReader({ commits: history(2), status: "ready" });
    const ask = reader.ask;
    vi.spyOn(reader, "ask").mockImplementation((query, signal) =>
      query._tag === "Commits"
        ? Promise.resolve([] as never)
        : ask(query, signal),
    );
    const openDetails = vi.fn();
    const screen = await render(
      <ScopedGraph
        reader={reader}
        scope={repositoryScope({ readable: false })}
        onOpenDetails={openDetails}
      />,
    );
    await screen
      .getByRole("grid")
      .getByRole("row", { name: /^Commit 1,/ })
      .click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Open details" }))
      .toHaveAttribute("aria-disabled", "true");
    await screen.getByRole("menuitem", { name: "Copy" }).click();
    await screen.getByRole("menuitem", { name: "Subject" }).click();
    await expect
      .element(screen.getByText("Commit metadata is not available yet."))
      .toBeVisible();
    expect(openDetails).not.toHaveBeenCalled();
  });

  it("keeps ref labels out of the Tab order and copies their names from the commit menu", async () => {
    const reader = historyReader({ commits: history(2), status: "ready" });
    const oid = history(2)[0]?.oid ?? "";
    reader.publish({
      refTargets: [
        { name: "main", oid, type: "branch" },
        { name: "origin/main", oid, type: "remote-branch" },
        { name: "v1.0.0", oid, type: "tag" },
      ],
    });
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    await expect.element(grid.getByText("v1.0.0")).toBeVisible();
    grid.element().focus();
    await userEvent.keyboard("{Tab}");
    expect(grid.element().contains(document.activeElement)).toBe(false);

    grid.element().focus();
    await userEvent.keyboard("{Home}{Shift>}{F10}{/Shift}");
    await screen.getByRole("menuitem", { name: "Copy" }).click();
    await expect
      .element(screen.getByRole("menu").last())
      .toMatchTextContent(/^SHA(Ctrl\+C|⌘C)Subjectmainorigin\/mainv1\.0\.0$/);
    await screen.getByRole("menuitem", { name: "v1.0.0" }).click();

    expect(copy).toHaveBeenLastCalledWith("v1.0.0");
    copy.mockRestore();
  });

  it("selects the invoking commit and opens its menu from the keyboard", async () => {
    const commits = history(4);
    const reader = historyReader({ commits, status: "ready" });
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const screen = await renderGraph(reader);
    const grid = screen.getByRole("grid");
    await grid.getByRole("row", { name: /^Commit 0,/ }).click();
    await grid
      .getByRole("row", { name: /^Commit 2,/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Copy" }).click();
    await screen.getByRole("menuitem", { name: "Subject" }).click();
    expect(copy).toHaveBeenLastCalledWith("Commit 2");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "false");
    await expect.element(grid).toHaveFocus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen.getByRole("menuitem", { name: "Copy" }).click();
    await screen.getByRole("menuitem", { name: "SHA" }).click();
    expect(copy).toHaveBeenLastCalledWith(commits[2]?.oid);
    await userEvent.keyboard("{Control>}");
    await grid.getByRole("row", { name: /^Commit 0,/ }).click();
    await userEvent.keyboard("{/Control}");
    await grid
      .getByRole("row", { name: /^Commit 2,/ })
      .click({ button: "right" });
    await userEvent.keyboard("{Escape}");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 2,/ }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Escape}");
    grid
      .element()
      .dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
    copy.mockRestore();
  });
});

function ScopedGraph({
  reader,
  scope,
  onOpenDetails,
}: {
  readonly reader: ReturnType<typeof historyReader>;
  readonly scope: RepositoryScope;
  readonly onOpenDetails?: (oid: string) => void;
}) {
  return (
    <div style={{ height: 520, width: 900 }}>
      <RepositoryScopeProvider scope={scope}>
        <CommitGraphFixture
          reader={reader}
          repositoryName="rebase-test"
          roots={[{ name: "main", oid: "0".repeat(40), type: "branch" }]}
          {...(onOpenDetails === undefined ? {} : { onOpenDetails })}
        />
      </RepositoryScopeProvider>
    </div>
  );
}

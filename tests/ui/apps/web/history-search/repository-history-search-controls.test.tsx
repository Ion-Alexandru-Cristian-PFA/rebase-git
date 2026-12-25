import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  maximumMatches,
  type SearchUpdate,
} from "#contracts/history-search/history-search.contract.ts";
import type { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import { repositoryScope } from "#tests-support/fixtures.ts";
import { historyCommit, historyOid } from "#tests-support/history.ts";
import { render } from "#tests-support/render.tsx";
import { RepositoryHistorySearchControls } from "#web/features/history-search/repository-history-search-controls.tsx";
import type {
  HistorySearchCount,
  HistorySearchPage,
  HistorySnapshot,
} from "#web/features/repository-history/history-worker-protocol.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import type { EnvironmentSubscriptions } from "#web/platform/query/environment-context.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";
import { createStore } from "#web/platform/store/store.ts";

type Search = (
  query: {
    readonly text: string;
    readonly limit: number;
    readonly cursor?: string;
  },
  signal?: AbortSignal,
) => Promise<HistorySearchPage>;

const snapshot: HistorySnapshot = {
  revision: 1,
  status: "ready",
  synchronization: "complete",
  commitCount: 100,
  refTargets: [
    { name: "main", type: "branch", oid: commit(0).oid },
    { name: "v1", type: "tag", oid: commit(0).oid },
    { name: "side", type: "branch", oid: commit(9).oid },
  ],
};

describe("history search controls", () => {
  it("loads further matches by scrolling without opening a commit", async () => {
    const reader = searchable(
      vi
        .fn<Search>()
        .mockResolvedValueOnce({
          ...result(Array.from({ length: 20 }, (_, index) => commit(index))),
          cursor: "more",
        })
        .mockResolvedValueOnce(result([commit(20), commit(21)])),
    );
    const onNavigate = vi.fn(async () => {});
    await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    const input = page.getByRole("searchbox");
    await input.click();
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
    await input.fill("history");
    const matches = page.getByRole("region", { name: "Search matches" });
    await expect.element(matches).toBeVisible();
    const element = matches.element();
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event("scroll"));
    await expect.poll(() => reader.search).toHaveBeenCalledTimes(2);
    expect(onNavigate).not.toHaveBeenCalled();
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event("scroll"));
    await page
      .getByRole("button", { name: /Repair shallow history 21/ })
      .click();
    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledWith(commit(21).oid, expect.any(AbortSignal), {
        keepFocus: false,
      });
  });

  it("counts every match while only the first page is shown", async () => {
    await render(
      <RepositoryHistorySearchControls
        history={searchable(
          vi.fn<Search>().mockResolvedValue({
            ...result(Array.from({ length: 20 }, (_, index) => commit(index))),
            cursor: "more",
          }),
        )}
        snapshot={snapshot}
        onNavigate={async () => {}}
        onClear={vi.fn()}
      />,
    );

    await page.getByRole("searchbox").fill("history");

    await expect.element(page.getByText("1/64", { exact: true })).toBeVisible();
  });

  it("keeps opening a result while history changes and refreshes afterwards", async () => {
    const reader = searchable(
      vi.fn<Search>().mockResolvedValue(result([commit(1)])),
    );
    const signals: AbortSignal[] = [];
    let finish = () => {};
    const onNavigate = vi.fn((_oid: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const screen = await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("history");
    await page
      .getByRole("button", { name: /Repair shallow history 1/ })
      .click();
    await expect.poll(() => onNavigate).toHaveBeenCalledOnce();

    await screen.rerender(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision: 2 }}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );

    expect(signals.map((signal) => signal.aborted)).toEqual([false]);
    expect(reader.search).toHaveBeenCalledOnce();
    flushSync(() => finish());
    await page.getByRole("searchbox").click();
    await expect.poll(() => reader.search).toHaveBeenCalledTimes(2);
  });

  it("keeps one request in Strict Mode and transfers the query on repository switching", async () => {
    const signals: AbortSignal[] = [];
    const search = vi.fn<Search>((_query, signal) => {
      if (signal !== undefined) signals.push(signal);
      return new Promise(() => {});
    });
    const first = searchable(search);
    const second = searchable(search);
    const onNavigate = vi.fn(async () => {});
    const screen = await render(
      <StrictMode>
        <RepositoryHistorySearchControls
          history={first}
          snapshot={snapshot}
          onNavigate={onNavigate}
          onClear={vi.fn()}
        />
      </StrictMode>,
    );
    await page.getByRole("searchbox").fill("history");
    await expect.poll(() => search).toHaveBeenCalledTimes(1);
    await screen.rerender(
      <StrictMode>
        <RepositoryHistorySearchControls
          history={second}
          snapshot={snapshot}
          onNavigate={onNavigate}
          onClear={vi.fn()}
        />
      </StrictMode>,
    );
    await expect.poll(() => search).toHaveBeenCalledTimes(2);
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    await expect.element(page.getByRole("searchbox")).toHaveValue("history");
    await screen.unmount();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("continues sparse pages and shows cached metadata and partial offline coverage", async () => {
    const reader = searchable(
      vi
        .fn<Search>()
        .mockResolvedValueOnce({ ...result([]), cursor: "continue" })
        .mockResolvedValueOnce({
          ...result([commit(1)]),
          complete: false,
          commitCount: 42,
        }),
    );
    await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={vi.fn()}
        onClear={vi.fn()}
        offline
      />,
    );
    await page
      .getByRole("searchbox", { name: "Search history" })
      .fill("shallow");
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeVisible();
    expect(reader.search).toHaveBeenNthCalledWith(
      2,
      { text: "shallow", cursor: "continue", limit: 20 },
      expect.any(AbortSignal),
    );
    await expect
      .element(page.getByText("Offline · Partial results"))
      .toBeVisible();
    await expect
      .element(page.getByRole("searchbox"))
      .toHaveAttribute("maxlength", "256");
  });

  it("shows when a match was made and marks what matched, also outside the message", async () => {
    await render(
      <RepositoryHistorySearchControls
        history={searchable(
          vi.fn<Search>().mockResolvedValue(result([commit(0), commit(1)])),
        )}
        snapshot={snapshot}
        onNavigate={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    const input = page.getByRole("searchbox", { name: "Search history" });
    const match = (index: number) =>
      page.getByRole("button", {
        name: new RegExp(`Repair shallow history ${index}`),
      });
    const marked = (index: number) =>
      [...match(index).element().querySelectorAll("mark")].map(
        (mark) => mark.textContent,
      );

    await input.fill("SHALLOW v1");
    await expect.element(match(0)).toMatchTextContent(/Alex I\..+v1/);
    expect(marked(0)).toEqual(["shallow", "v1"]);
    await expect.element(match(1)).not.toMatchTextContent("alex@example.test");
    expect(marked(1)).toEqual(["shallow"]);

    await input.fill("author:al");
    await expect.poll(() => marked(1)).toEqual(["Al"]);

    await input.fill("example.test");
    await expect.element(match(1)).toMatchTextContent("alex@example.test");
    await expect.poll(() => marked(1)).toEqual(["example.test"]);
  });

  it("reports no matches only once the whole history was searched", async () => {
    const reader = searchable(
      vi.fn<Search>().mockResolvedValue({ ...result([]), complete: false }),
    );
    const controls = (synchronization: HistorySnapshot["synchronization"]) => (
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, synchronization }}
        onNavigate={vi.fn()}
        onClear={vi.fn()}
      />
    );
    const screen = await render(controls("syncing"));
    await page.getByRole("searchbox").fill("needle");
    await expect
      .element(page.getByText("Still loading history…"))
      .toBeVisible();

    await screen.rerender(controls("idle"));
    await expect.element(page.getByText("No matches so far.")).toBeVisible();

    reader.search.mockResolvedValue(result([]));
    await screen.rerender(controls("complete"));
    await expect.element(page.getByText("No matches.")).toBeVisible();

    await page.getByRole("button", { name: "Search changed lines" }).click();
    await expect
      .element(page.getByRole("searchbox", { name: "Search changed lines" }))
      .toHaveValue("needle");
  });

  it("uses the same navigation handlers for result clicks, Enter, Shift Enter", async () => {
    const reader = searchable(
      vi
        .fn<Search>()
        .mockResolvedValueOnce({
          ...result([commit(1), commit(2)]),
          cursor: "next",
        })
        .mockResolvedValue(result([commit(3)])),
    );
    const onNavigate = vi.fn(async () => undefined);
    await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    const input = page.getByRole("searchbox");
    await input.fill("history");
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => onNavigate)
      .toHaveBeenLastCalledWith(commit(1).oid, expect.any(AbortSignal), {
        keepFocus: true,
      });
    const results = page.getByRole("dialog", {
      name: "History search results",
    });
    await expect.element(results).not.toBeInTheDocument();
    await expect.element(input).toHaveFocus();
    await input.click();
    await page
      .getByRole("button", { name: /Repair shallow history 2/ })
      .click();
    await expect
      .poll(() => onNavigate)
      .toHaveBeenLastCalledWith(commit(2).oid, expect.any(AbortSignal), {
        keepFocus: false,
      });
    await expect.element(results).not.toBeInTheDocument();
    await input.click();
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await expect
      .poll(() => onNavigate)
      .toHaveBeenLastCalledWith(commit(1).oid, expect.any(AbortSignal), {
        keepFocus: true,
      });
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => onNavigate)
      .toHaveBeenLastCalledWith(commit(2).oid, expect.any(AbortSignal), {
        keepFocus: true,
      });
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => onNavigate)
      .toHaveBeenLastCalledWith(commit(3).oid, expect.any(AbortSignal), {
        keepFocus: true,
      });
    expect(reader.search).toHaveBeenLastCalledWith(
      { text: "history", cursor: "next", limit: 20 },
      expect.any(AbortSignal),
    );
    await expect.element(page.getByText("3/3")).toBeVisible();
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await input.click();
    await expect.element(results).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveValue("history");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveValue("");
  });

  it("reaches the search with Ctrl+F, opens an arrowed result and clears with Escape", async () => {
    const onNavigate = vi.fn(async () => undefined);
    await render(
      <>
        <button type="button">Elsewhere</button>
        <RepositoryHistorySearchControls
          history={searchable(
            vi
              .fn<Search>()
              .mockResolvedValue(result([commit(1), commit(2), commit(3)])),
          )}
          snapshot={snapshot}
          onNavigate={onNavigate}
          onClear={vi.fn()}
        />
      </>,
    );
    const input = page.getByRole("searchbox");
    const second = page.getByRole("button", {
      name: /Repair shallow history 2/,
    });
    await page.getByRole("button", { name: "Elsewhere" }).click();
    await userEvent.keyboard("{Control>}f{/Control}");
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("history");
    await expect.element(second).toBeVisible();

    await userEvent.keyboard(
      "{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}{ArrowUp}",
    );
    await expect.element(second).toHaveAttribute("aria-current", "true");
    await expect
      .element(input)
      .toHaveAttribute("aria-activedescendant", second.element().id);
    for (const key of ["Enter", "Escape"])
      input.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          repeat: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    await expect.element(second).toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledExactlyOnceWith(commit(2).oid, expect.any(AbortSignal), {
        keepFocus: true,
      });
    await expect.element(second).not.toBeInTheDocument();

    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("{Control>}f{/Control}");
    await expect.element(second).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(second).not.toBeInTheDocument();
    await expect.element(input).toHaveValue("history");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveValue("");
    await expect
      .element(page.getByRole("button", { name: "Elsewhere" }))
      .toHaveFocus();
  });

  it("goes back to the graph with Escape after a click into the field", async () => {
    const onLeave = vi.fn();
    await render(
      <RepositoryHistorySearchControls
        history={searchable(vi.fn<Search>().mockResolvedValue(result([])))}
        snapshot={snapshot}
        onNavigate={vi.fn()}
        onClear={vi.fn()}
        onLeave={onLeave}
      />,
    );
    await page.getByRole("searchbox").click();

    await userEvent.keyboard("{Escape}{Escape}");

    expect(onLeave).toHaveBeenCalled();
  });

  it("forgets an early Enter once the search is left", async () => {
    const found = Promise.withResolvers<ReturnType<typeof result>>();
    const onNavigate = vi.fn(async () => undefined);
    await render(
      <RepositoryHistorySearchControls
        history={searchable(vi.fn<Search>().mockReturnValue(found.promise))}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").click();

    await userEvent.keyboard("history{Enter}y{Backspace}");
    found.resolve(result([commit(1), commit(2)]));

    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("stays where the user went after an early Enter", async () => {
    const found = Promise.withResolvers<ReturnType<typeof result>>();
    const onNavigate = vi.fn(async () => undefined);
    await render(
      <>
        <RepositoryHistorySearchControls
          history={searchable(vi.fn<Search>().mockReturnValue(found.promise))}
          snapshot={snapshot}
          onNavigate={onNavigate}
          onClear={vi.fn()}
        />
        <button type="button">Elsewhere</button>
      </>,
    );
    await page.getByRole("searchbox").click();
    await userEvent.keyboard("history{Enter}");

    await page.getByRole("button", { name: "Elsewhere" }).click();
    found.resolve(result([commit(1), commit(2)]));

    await expect.element(page.getByText("2", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("dialog", { name: "History search results" }))
      .not.toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("keeps the highlighted match when the history changes", async () => {
    const first = result([commit(1)]);
    const reader = searchable(
      vi.fn<Search>(({ cursor }) =>
        Promise.resolve(
          cursor === undefined
            ? { ...first, cursor: "more" }
            : result([commit(2), commit(3)]),
        ),
      ),
    );
    const onNavigate = vi.fn(async () => undefined);
    const controls = (revision: number) => (
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision }}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />
    );
    const screen = await render(controls(1));
    await page.getByRole("searchbox").fill("history");
    const last = page.getByRole("button", { name: /Repair shallow history 3/ });
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(last).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(last).toHaveAttribute("aria-current", "true");
    const searches = reader.search.mock.calls.length;

    await screen.rerender(controls(2));
    await expect
      .poll(() => reader.search.mock.calls.length)
      .toBeGreaterThan(searches + 1);
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledExactlyOnceWith(
        commit(3).oid,
        expect.any(AbortSignal),
        expect.anything(),
      );
  });

  it("opens the first result when Enter is pressed before the results arrive", async () => {
    const found = Promise.withResolvers<ReturnType<typeof result>>();
    const onNavigate = vi.fn(async () => undefined);
    await render(
      <RepositoryHistorySearchControls
        history={searchable(vi.fn<Search>().mockReturnValue(found.promise))}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").click();

    await userEvent.keyboard("history{Enter}");
    found.resolve(result([commit(1), commit(2)]));

    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledExactlyOnceWith(
        commit(1).oid,
        expect.any(AbortSignal),
        expect.anything(),
      );
  });

  it("cancels pending text and content revisions without showing stale results", async () => {
    let finish: ((value: HistorySearchPage) => void) | undefined;
    const reader = searchable(
      vi
        .fn<Search>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            }),
        )
        .mockResolvedValue(result([commit(2)])),
    );
    const onNavigate = vi.fn(async () => undefined);
    const screen = await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("old");
    await expect.poll(() => reader.search).toHaveBeenCalledTimes(1);
    const signal = reader.search.mock.calls[0]?.[1];
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Searching");
    await page.getByRole("searchbox").fill("new");
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 2/ }))
      .toBeVisible();
    expect(signal?.aborted).toBe(true);
    flushSync(() => finish?.(result([commit(1)])));
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 2/ }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .not.toBeInTheDocument();
    expect(reader.search).toHaveBeenCalledTimes(2);
    await screen.rerender(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision: 2 }}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await expect.poll(() => reader.search).toHaveBeenCalledTimes(3);
  });

  it("refreshes hidden matches only when they are shown or opened by keyboard", async () => {
    const reader = searchable(
      vi.fn<Search>().mockResolvedValue(result([commit(1)])),
    );
    const onNavigate = vi.fn(async () => {});
    const screen = await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    const input = page.getByRole("searchbox");
    await input.fill("history");
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(input).toHaveAttribute("aria-expanded", "false");
    reader.search.mockResolvedValue(result([commit(3)]));

    await screen.rerender(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision: 2 }}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    expect(reader.search).toHaveBeenCalledOnce();
    reader.search.mockRejectedValueOnce(new Error("Storage is busy"));
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => reader.search).toHaveBeenCalledTimes(2);
    await expect.element(input).not.toHaveAttribute("aria-busy", "true");
    expect(onNavigate).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledWith(commit(3).oid, expect.any(AbortSignal), {
        keepFocus: true,
      });
    expect(reader.search).toHaveBeenCalledTimes(3);
  });

  it("opens the clicked match when a pending refresh moves it", async () => {
    const reader = searchable(
      vi.fn<Search>().mockResolvedValue(result([commit(1)])),
    );
    const onNavigate = vi.fn(async () => {});
    const screen = await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("history");
    const match = page.getByRole("button", {
      name: /Repair shallow history 1/,
    });
    await expect.element(match).toBeVisible();
    reader.search
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue(result([commit(3), commit(1)]));
    await screen.rerender(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision: 2 }}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );

    await match.click();

    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledWith(commit(1).oid, expect.any(AbortSignal), {
        keepFocus: false,
      });
  });

  it("searches typed text once after hidden matches went stale", async () => {
    const reader = searchable(
      vi.fn<Search>().mockResolvedValue(result([commit(1)])),
    );
    const screen = await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={async () => {}}
        onClear={vi.fn()}
      />,
    );
    const input = page.getByRole("searchbox");
    await input.fill("history");
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await screen.rerender(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision: 2 }}
        onNavigate={async () => {}}
        onClear={vi.fn()}
      />,
    );

    await input.fill("shallow");

    await expect.element(input).toHaveAttribute("aria-expanded", "true");
    expect(reader.search.mock.calls.map(([query]) => query.text)).toEqual([
      "history",
      "shallow",
    ]);
  });

  it("shows a scrolled away result again before Enter opens it", async () => {
    const reader = searchable(
      vi
        .fn<Search>()
        .mockResolvedValue(
          result(Array.from({ length: 60 }, (_, index) => commit(index + 1))),
        ),
    );
    const onNavigate = vi.fn(async () => undefined);
    await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("history");
    const list = page.getByRole("region", { name: "Search matches" });
    await expect.element(list).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    list.element().scrollTo({ top: 1_000 });
    await expect.poll(() => list.element().scrollTop).toBe(1_000);

    await userEvent.keyboard("{Enter}");
    await expect.poll(() => list.element().scrollTop).toBeLessThan(100);
    expect(onNavigate).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => onNavigate).toHaveBeenCalledOnce();
  });

  it("preserves the selected OID across content updates without navigating again", async () => {
    const reader = searchable(
      vi.fn<Search>().mockResolvedValue(result([commit(1), commit(2)])),
    );
    const onNavigate = vi.fn(async () => undefined);
    const screen = await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("history");
    await page
      .getByRole("button", { name: /Repair shallow history 2/ })
      .click();
    reader.search.mockResolvedValue(result([commit(3), commit(1), commit(2)]));
    await screen.rerender(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision: 2 }}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").click();
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 2/ }))
      .toHaveAttribute("aria-current", "true");
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("finds the opened commit again behind empty pages after a refresh", async () => {
    const selectedPage = 7;
    const reader = searchable(
      vi.fn<Search>().mockResolvedValue(result([commit(99)])),
    );
    const onNavigate = vi.fn(async () => undefined);
    const screen = await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("history");
    await page
      .getByRole("button", { name: /Repair shallow history 99/ })
      .click();
    reader.search.mockClear();
    reader.search.mockImplementation(async (query) => {
      const index = Number(query.cursor ?? 0);
      return {
        ...result(index === selectedPage ? [commit(99)] : []),
        ...(index < selectedPage ? { cursor: String(index + 1) } : {}),
      };
    });
    await screen.rerender(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={{ ...snapshot, revision: 2 }}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").click();
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 99/ }))
      .toHaveAttribute("aria-current", "true");
    expect(reader.search).toHaveBeenCalledTimes(selectedPage + 1);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("searches changed lines on every branch, stops, and opens a match with its files", async () => {
    const reader = searchable(vi.fn<Search>());
    const lookup = Promise.withResolvers<RepositoryCommit[]>();
    const ask = vi
      .spyOn(reader, "ask")
      .mockImplementationOnce(() => lookup.promise as never);
    const { runs, subscribe } = codeSearches();
    const onNavigate = vi.fn(async () => {});
    const scope = repositoryScope();
    await render(
      <RepositoryScopeProvider scope={scope}>
        <RepositoryHistorySearchControls
          history={reader}
          snapshot={snapshot}
          onNavigate={onNavigate}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );

    const mode = page.getByRole("button", { name: "Search mode, Commits" });
    await mode.click();
    await userEvent.keyboard("{Escape}");
    await expect.element(mode).toHaveFocus();
    await mode.click();
    await page.getByRole("menuitemradio", { name: "Changed lines" }).click();
    await expect
      .element(page.getByRole("searchbox", { name: "Search changed lines" }))
      .toHaveFocus();
    await userEvent.keyboard("needle");
    await expect
      .element(page.getByRole("searchbox", { name: "Search changed lines" }))
      .toHaveValue("needle");
    await page.getByRole("textbox", { name: "Path" }).fill("src");

    await expect
      .poll(() => runs.at(-1)?.input)
      .toEqual({
        repositoryId: scope.repositoryId,
        worktreePath: scope.worktreePath,
        within: "Changes",
        text: "needle",
        roots: [commit(0).oid, commit(9).oid],
        path: "src",
      });
    await expect
      .element(
        page.getByRole("button", { name: "Search mode, Changed lines in src" }),
      )
      .toBeInTheDocument();
    const latest = runs.at(-1);
    expect(runs.slice(0, -1).every((run) => run.signal.aborted)).toBe(true);
    flushSync(() => {
      latest?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(1).oid, paths: ["src/a.ts", "lib/a.ts"] }],
      });
    });
    await expect.poll(() => ask.mock.calls.length).toBe(1);
    flushSync(() => {
      latest?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(2).oid, paths: ["src/c.ts"] }],
      });
      latest?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(3).oid, paths: ["src/d.ts"] }],
      });
      latest?.accept({ _tag: "SearchProgress", percent: 40 });
    });
    lookup.resolve([commit(1)]);
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toMatchTextContent("a.ts (src), a.ts (lib)");
    await expect
      .element(page.getByRole("progressbar", { name: "Search progress" }))
      .toHaveAttribute("value", "40");
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 3/ }))
      .toMatchTextContent("d.ts");
    expect(ask.mock.calls.map(([query]) => query)).toEqual([
      { _tag: "Commits", oids: [commit(1).oid] },
      { _tag: "Commits", oids: [commit(2).oid, commit(3).oid] },
    ]);

    await page.getByRole("button", { name: "Stop" }).click();
    expect(latest?.signal.aborted).toBe(true);
    await expect.element(page.getByRole("progressbar")).not.toBeInTheDocument();
    await userEvent.type(
      page.getByRole("searchbox", { name: "Search changed lines" }),
      "{Enter}",
    );

    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledWith(commit(1).oid, expect.any(AbortSignal), {
        keepFocus: true,
        match: {
          _tag: "Changes",
          text: "needle",
          paths: ["src/a.ts", "lib/a.ts"],
        },
      });
    await expect.element(page.getByText("1/3")).toBeVisible();
  });

  it("searches full messages, shows the matching line and opens the commit", async () => {
    const { runs, subscribe } = codeSearches();
    const onNavigate = vi.fn(async () => {});
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={searchable(vi.fn<Search>())}
          snapshot={snapshot}
          onNavigate={onNavigate}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Full messages" }).click();
    await page
      .getByRole("searchbox", { name: "Search full messages" })
      .fill("needle");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ within: "Messages", text: "needle" });
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(1).oid, paths: [], line: "Closes needle 12" }],
      });
      runs.at(-1)?.finish();
    });
    const match = page.getByRole("button", { name: /Closes needle 12/ });
    await match.click();

    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledWith(commit(1).oid, expect.any(AbortSignal), {
        keepFocus: false,
        match: { _tag: "Message", text: "needle" },
      });
  });

  it("lists a match once its commit arrives in the local history, during and after the search", async () => {
    const { runs, subscribe } = codeSearches();
    const reader = searchable(vi.fn<Search>());
    const ask = vi.spyOn(reader, "ask");
    const tree = (current: HistorySnapshot) => (
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={reader}
          snapshot={current}
          onNavigate={async () => {}}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>
    );
    const syncing = { ...snapshot, synchronization: "syncing" as const };
    const screen = await render(tree(syncing), { environment: { subscribe } });
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Full messages" }).click();
    ask.mockResolvedValue([] as never);
    await page
      .getByRole("searchbox", { name: "Search full messages" })
      .fill("needle");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ text: "needle" });
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(1).oid, paths: [], line: "Closes needle 12" }],
      });
    });
    await expect
      .poll(() => ask.mock.calls.some(([query]) => query._tag === "Commits"))
      .toBe(true);

    ask.mockResolvedValue([commit(1)] as never);
    await screen.rerender(tree({ ...syncing, revision: 2 }));
    await expect
      .element(page.getByRole("button", { name: /Closes needle 12/ }))
      .toBeVisible();

    ask.mockResolvedValue([] as never);
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(2).oid, paths: [], line: "Reopens needle 7" }],
      });
      runs.at(-1)?.finish();
    });
    await expect.element(page.getByRole("progressbar")).not.toBeInTheDocument();

    ask.mockResolvedValue([commit(2)] as never);
    await screen.rerender(tree({ ...snapshot, revision: 3 }));
    await expect
      .element(page.getByRole("button", { name: /Reopens needle 7/ }))
      .toBeVisible();
  });

  it("searches messages again when it is reopened after a branch moved", async () => {
    const { runs, subscribe } = codeSearches();
    const controls = (refTargets: HistorySnapshot["refTargets"]) => (
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={searchHistory}
          snapshot={{ ...snapshot, refTargets }}
          onNavigate={async () => {}}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>
    );
    const searchHistory = searchable(vi.fn<Search>());
    const screen = await render(controls(snapshot.refTargets), {
      environment: { subscribe },
    });
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Full messages" }).click();
    const input = page.getByRole("searchbox", { name: "Search full messages" });
    await input.fill("needle");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ text: "needle" });
    flushSync(() => runs.at(-1)?.finish());
    await expect.element(page.getByText("No matches.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    const before = runs.length;

    await screen.rerender(
      controls([{ name: "main", type: "branch", oid: commit(3).oid }]),
    );
    expect(runs).toHaveLength(before);
    await input.click();

    await expect.poll(() => runs).toHaveLength(before + 1);
    expect(runs.at(-1)?.input).toMatchObject({ roots: [commit(3).oid] });
  });

  it("keeps the mode menu open when its click closes the results", async () => {
    await render(
      <RepositoryHistorySearchControls
        history={searchable(vi.fn<Search>(async () => result([commit(1)])))}
        snapshot={snapshot}
        onNavigate={async () => {}}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("history");
    const results = page.getByRole("dialog", {
      name: "History search results",
    });
    await expect.element(results).toBeVisible();
    await page
      .getByRole("button", { name: /^Search mode/ })
      .click({ delay: 150 });

    await expect.element(results).not.toBeInTheDocument();
    await expect.element(page.getByRole("searchbox")).not.toHaveFocus();
    await page.getByRole("menuitemradio", { name: "Changed lines" }).click();
    await expect.element(page.getByRole("searchbox")).toHaveFocus();
  });

  it("replaces a whole field query and forgets the path when the mode changes", async () => {
    const { runs, subscribe } = codeSearches();
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={searchable(vi.fn<Search>(async () => result([])))}
          snapshot={snapshot}
          onNavigate={async () => {}}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );
    const mode = page.getByRole("button", { name: /^Search mode/ });
    const choose = async (name: string) => {
      await mode.click();
      await page.getByRole("menuitemradio", { name }).click();
    };
    const input = page.getByRole("searchbox");
    await input.fill('author:"Ada" ref:"main"');
    await expect
      .element(page.getByRole("button", { name: "Search changed lines" }))
      .not.toBeInTheDocument();
    await choose("Changed lines");
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("refund");
    await expect.element(input).toHaveValue("refund");
    const path = page.getByRole("textbox", { name: "Path" });
    await path.fill("src/web");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ path: "src/web" });
    await choose("Commits");
    await choose("Changed lines");
    await expect.element(path).toHaveValue("");
  });

  it("opens the first match of a server search when Enter comes before it", async () => {
    const { runs, subscribe } = codeSearches();
    const onNavigate = vi.fn(async () => {});
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={searchable(vi.fn<Search>())}
          snapshot={snapshot}
          onNavigate={onNavigate}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Full messages" }).click();
    await page
      .getByRole("searchbox", { name: "Search full messages" })
      .fill("needle");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => runs.length).toBeGreaterThan(0);
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(1).oid, paths: [], line: "Closes needle 12" }],
      });
    });

    await expect
      .poll(() => onNavigate)
      .toHaveBeenCalledExactlyOnceWith(
        commit(1).oid,
        expect.any(AbortSignal),
        expect.anything(),
      );
  });

  it("starts an author search from the search menu", async () => {
    await render(
      <RepositoryHistorySearchControls
        history={searchable(vi.fn<Search>(async () => result([])))}
        snapshot={snapshot}
        onNavigate={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitem", { name: "Author" }).click();
    const input = page.getByRole("searchbox", { name: "Search history" });
    await expect.element(input).toHaveFocus();
    await expect.element(input).toHaveValue('author:""');
    await userEvent.keyboard("Ada Hopper");
    await expect.element(input).toHaveValue('author:"Ada Hopper"');
  });

  it("keeps matches usable after stopping while one is opening", async () => {
    const { runs, subscribe } = codeSearches();
    const open = vi.fn(() => new Promise<void>(() => {}));
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={searchable(vi.fn<Search>())}
          snapshot={snapshot}
          onNavigate={open}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Changed lines" }).click();
    await page
      .getByRole("searchbox", { name: "Search changed lines" })
      .fill("needle");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ text: "needle" });
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(1).oid, paths: ["src/a.ts"] }],
      });
    });
    const match = page.getByRole("button", {
      name: /Repair shallow history 1/,
    });
    await match.click();
    await page.getByRole("searchbox").click();
    await expect.element(match).toBeDisabled();

    await page.getByRole("button", { name: "Stop" }).click();

    await match.click();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("tells a stopped code search from a finished one and searches again", async () => {
    const { runs, subscribe } = codeSearches();
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={searchable(vi.fn<Search>())}
          snapshot={snapshot}
          onNavigate={async () => {}}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Changed lines" }).click();
    await page
      .getByRole("searchbox", { name: "Search changed lines" })
      .fill("needle");
    await page.getByRole("button", { name: "Stop" }).click();

    await expect.element(page.getByText("Search stopped")).toBeVisible();
    await expect.element(page.getByText("No matches.")).not.toBeInTheDocument();
    const again = page.getByRole("button", { name: "Search again" });
    await expect.element(again).toHaveFocus();
    const searches = runs.length;
    await again.click();
    await expect.poll(() => runs.length).toBe(searches + 1);
    await expect.element(page.getByRole("progressbar")).toBeVisible();
    await expect
      .element(page.getByText("Search stopped"))
      .not.toBeInTheDocument();
  });

  it("says when only the first matches are listed", async () => {
    const reader = searchable(vi.fn<Search>());
    vi.spyOn(reader, "ask").mockImplementation(
      (query) =>
        Promise.resolve(
          query._tag === "Commits"
            ? query.oids.map((_, index) => commit(index))
            : [],
        ) as never,
    );
    const { runs, subscribe } = codeSearches();
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={reader}
          snapshot={snapshot}
          onNavigate={async () => {}}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Changed lines" }).click();
    const input = page.getByRole("searchbox", { name: "Search changed lines" });
    await input.fill("Needle");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ text: "Needle" });
    flushSync(() => runs.at(-1)?.finish());
    await expect.element(page.getByText("No matches.")).toBeVisible();

    await input.fill("needle");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ text: "needle" });
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: Array.from({ length: maximumMatches }, (_, index) => ({
          oid: commit(index).oid,
          paths: ["src/a.ts"],
        })),
      });
      runs.at(-1)?.finish();
    });

    await expect.element(page.getByText("First 1,000 matches")).toBeVisible();
    await userEvent.type(input, "{Enter}");
    await expect.element(page.getByText("1/1,000+")).toBeVisible();
  });

  it("opens a match with Enter from Path and clears the path with the query", async () => {
    const { runs, subscribe } = codeSearches();
    const open = vi.fn(async () => {});
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={searchable(vi.fn<Search>())}
          snapshot={snapshot}
          onNavigate={open}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );
    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Changed lines" }).click();
    await page
      .getByRole("searchbox", { name: "Search changed lines" })
      .fill("needle");
    const path = page.getByRole("textbox", { name: "Path" });
    await path.fill("src");
    await expect.poll(() => runs.at(-1)?.input).toMatchObject({ path: "src" });
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(1).oid, paths: ["src/a.ts"] }],
      });
    });
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeVisible();

    await path.click();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => open).toHaveBeenCalledOnce();
    await page.getByRole("button", { name: "Clear history search" }).click();

    await expect.element(path).toHaveValue("");
    await expect
      .element(page.getByRole("searchbox", { name: "Search changed lines" }))
      .toHaveValue("");
  });

  it("reports a failed match lookup instead of searching forever", async () => {
    const reader = searchable(vi.fn<Search>());
    vi.spyOn(reader, "ask").mockRejectedValueOnce(new Error("Unavailable"));
    const { runs, subscribe } = codeSearches();
    await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <RepositoryHistorySearchControls
          history={reader}
          snapshot={snapshot}
          onNavigate={async () => {}}
          onClear={vi.fn()}
        />
      </RepositoryScopeProvider>,
      { environment: { subscribe } },
    );

    await page.getByRole("button", { name: "Search mode, Commits" }).click();
    await page.getByRole("menuitemradio", { name: "Changed lines" }).click();
    await page
      .getByRole("searchbox", { name: "Search changed lines" })
      .fill("needle");
    await expect
      .poll(() => runs.at(-1)?.input)
      .toMatchObject({ text: "needle" });
    flushSync(() => {
      runs.at(-1)?.accept({
        _tag: "SearchMatches",
        matches: [{ oid: commit(1).oid, paths: ["src/a.ts"] }],
      });
    });

    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Could not search cached history.");
    await expect.element(page.getByRole("progressbar")).not.toBeInTheDocument();
    expect(runs.at(-1)?.signal.aborted).toBe(true);
  });

  it("keeps pending navigation disabled and reports failures with a retry", async () => {
    let rejectNavigation: ((error: Error) => void) | undefined;
    const reader = searchable(
      vi
        .fn<Search>()
        .mockRejectedValueOnce(new Error("Unavailable"))
        .mockResolvedValue(result([commit(1)])),
    );
    const onNavigate = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectNavigation = reject;
        }),
    );
    await render(
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={onNavigate}
        onClear={vi.fn()}
      />,
    );
    await page.getByRole("searchbox").fill("history");
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Could not search cached history.");
    await page.getByRole("button", { name: "Retry" }).click();
    await page
      .getByRole("button", { name: /Repair shallow history 1/ })
      .click();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Opening result");
    await page.getByRole("searchbox").click();
    await expect
      .element(page.getByRole("button", { name: /Repair shallow history 1/ }))
      .toBeDisabled();
    rejectNavigation?.(new Error("Not found"));
    await expect
      .element(page.getByText("Couldn't open the search result"))
      .toBeVisible();
    await page.getByRole("button", { name: "Clear history search" }).click();
    await expect.element(page.getByRole("searchbox")).toHaveValue("");
    await expect
      .element(page.getByRole("dialog", { name: "History search results" }))
      .not.toBeInTheDocument();
  });
});

interface CodeSearchRun {
  readonly input: unknown;
  readonly accept: (update: SearchUpdate) => void;
  readonly signal: AbortSignal;
  readonly finish: () => void;
}

function codeSearches() {
  const runs: CodeSearchRun[] = [];
  const subscribe: EnvironmentSubscriptions = (_route, input, accept, signal) =>
    new Promise((finish) => {
      runs.push({
        input,
        accept: accept as (update: SearchUpdate) => void,
        signal,
        finish: () => finish(undefined),
      });
    });
  return { runs, subscribe };
}

function result(commits: readonly RepositoryCommit[]): HistorySearchPage {
  return { commits, complete: true, commitCount: 100 };
}

function moreMatches(cursor: string): HistorySearchCount {
  if (cursor === "more") return { count: 40, cursor: "older" };
  return { count: cursor === "older" ? 4 : 1 };
}

function searchable<Searching extends Search>(search: Searching) {
  return {
    ...createStore(snapshot),
    search,
    ask: (query, signal) =>
      query._tag === "Search"
        ? search(
            {
              text: query.text,
              limit: query.limit,
              ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            },
            signal,
          )
        : query._tag === "Commits"
          ? Promise.resolve(
              query.oids.map((oid) => commit(Number.parseInt(oid, 16))),
            )
          : query._tag === "SearchCount"
            ? Promise.resolve(moreMatches(query.cursor))
            : Promise.reject(new Error("Unexpected history query")),
    synchronize: () => {},
    close: () => {},
  } as RepositoryHistory & { readonly search: Searching };
}

function commit(index: number) {
  return historyCommit(
    historyOid(index),
    [],
    1_777_777_777 - index,
    `Repair shallow history ${index}`,
  );
}

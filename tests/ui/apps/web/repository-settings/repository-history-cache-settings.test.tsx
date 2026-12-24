import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { historyCache } from "#tests-support/history.ts";
import { render } from "#tests-support/render.tsx";
import type {
  HistorySnapshot,
  HistoryStorage,
} from "#web/features/repository-history/history-worker-protocol.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { RepositoryCacheSettings } from "#web/features/repository-settings/repository-cache-settings.tsx";
import { createStore } from "#web/platform/store/store.ts";

const identity = {
  environmentId: "environment-1",
  repositoryId: "repository-1",
};
const diagnostics: HistoryStorage = {
  usageBytes: 2048,
  quotaBytes: 4096,
  caches: [
    historyCache({
      environmentId: "environment-2",
      estimatedBytes: 512,
      state: "partial",
    }),
    historyCache({ ...identity, open: true }),
  ],
};

function historyReader() {
  const store = createStore<HistorySnapshot>({
    status: "ready",
    revision: 1,
    synchronization: "complete",
    commitCount: 12,
    refTargets: [],
  });
  const getCacheDiagnostics = vi.fn(async () => diagnostics);
  const manageCache = vi.fn(async (_action: string) => {});
  const history: RepositoryHistory = {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    ask: async (query) => {
      if (query._tag !== "Storage") throw new Error("Unexpected query");
      if (query.action !== "inspect") await manageCache(query.action);
      return (await getCacheDiagnostics()) as never;
    },
    synchronize: () => {},
    close: () => {},
  };
  return {
    ...history,
    getCacheDiagnostics,
    manageCache,
    publish: (value: HistorySnapshot) => store.set(value),
  };
}

async function openDialog(reader = historyReader()) {
  const changed = vi.fn();
  const screen = await render(
    <RepositoryCacheSettings
      connected
      history={reader}
      identity={identity}
      onCacheChanged={changed}
    />,
  );
  return { screen, reader, changed };
}

describe("repository history storage", () => {
  it("shows the size of the downloaded history", async () => {
    await openDialog();
    await expect.element(page.getByText(/1.0 KB/)).toBeVisible();
  });

  it("reports a failed view refresh after the cache changed", async () => {
    const { reader, changed } = await openDialog();
    changed.mockRejectedValueOnce(new Error("View refresh failed"));
    await page
      .getByRole("button", { name: "Clear downloaded history", exact: true })
      .click();
    await expect
      .element(page.getByText("Reopen the project to update it."))
      .toBeVisible();
    expect(reader.manageCache).toHaveBeenCalledExactlyOnceWith("clear");
  });

  it.each(["clear", "rebuild"] as const)(
    "%s runs at once and reports the affected identity",
    async (action) => {
      const labels = {
        clear: "Clear downloaded history",
        rebuild: "Download again",
      };
      const { reader, changed } = await openDialog();
      await page
        .getByRole("button", { name: labels[action], exact: true })
        .click();
      await expect
        .poll(() => reader.manageCache.mock.calls)
        .toEqual([[action]]);
      await expect.poll(() => changed.mock.calls).toEqual([[action, identity]]);
    },
  );

  it("shows action progress without trapping the user, then shows synchronization progress", async () => {
    const reader = historyReader();
    let finish: (() => void) | undefined;
    reader.manageCache.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await openDialog(reader);
    await page
      .getByRole("button", { name: "Download again", exact: true })
      .click();
    await expect
      .element(page.getByText("Updating history storage…"))
      .toBeVisible();
    await expect
      .element(
        page.getByRole("button", {
          name: "Clear downloaded history",
          exact: true,
        }),
      )
      .toBeDisabled();
    finish?.();
    reader.publish({
      status: "ready",
      revision: 2,
      synchronization: "syncing",
      commitCount: 256,
      refTargets: [],
    });
    await expect
      .element(page.getByText("Downloading history · 256 commits"))
      .toBeVisible();
  });

  it("recovers diagnostics and action failures and explains exhausted storage", async () => {
    const reader = historyReader();
    reader.getCacheDiagnostics.mockRejectedValueOnce(
      new Error("Storage unavailable"),
    );
    reader.getCacheDiagnostics.mockResolvedValue({
      ...diagnostics,
      usageBytes: 4096,
    });
    reader.manageCache.mockRejectedValueOnce(new Error("Quota exceeded"));
    reader.publish({
      status: "error",
      revision: 2,
      synchronization: "idle",
      commitCount: 0,
      refTargets: [],
      failure: { _tag: "StorageUnavailable" },
    });
    await openDialog(reader);
    await expect
      .element(page.getByText("Couldn't read the downloaded history."))
      .toBeVisible();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect
      .element(page.getByText(/Browser storage is full/))
      .toBeVisible();
    await page
      .getByRole("button", { name: "Clear downloaded history", exact: true })
      .click();
    await expect
      .element(page.getByText("Couldn't clear the downloaded history"))
      .toBeVisible();
    await expect
      .element(
        page.getByRole("button", { name: "Download again", exact: true }),
      )
      .toBeEnabled();
  });
});

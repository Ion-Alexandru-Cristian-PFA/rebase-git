import { useCallback, useEffect, useRef, useState } from "react";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import type { HistoryStorage } from "#web/features/repository-history/history-worker-protocol.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export type HistoryCacheAction = "clear" | "rebuild";

export interface HistoryCacheIdentity {
  readonly environmentId: string;
  readonly repositoryId: string;
}

export function useHistoryCacheManagement({
  history,
  identity,
  onCacheChanged,
}: {
  readonly history: RepositoryHistory;
  readonly identity: HistoryCacheIdentity;
  readonly onCacheChanged: (
    action: HistoryCacheAction,
    identity: HistoryCacheIdentity,
  ) => void | Promise<void>;
}) {
  const snapshot = useStore(history);
  const [diagnostics, setDiagnostics] = useState<HistoryStorage>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const errorToast = useErrorToast();
  const refresh = useCallback(async () => {
    setError(undefined);
    try {
      setDiagnostics(await history.ask({ _tag: "Storage", action: "inspect" }));
    } catch {
      setError("Couldn't read the downloaded history.");
    }
  }, [history]);
  const synchronized = snapshot.synchronization === "complete";
  const inspected = useRef<RepositoryHistory>(undefined);
  useEffect(() => {
    if (inspected.current === history && !synchronized) return;
    inspected.current = history;
    void refresh();
  }, [history, refresh, synchronized]);

  async function manage(action: HistoryCacheAction) {
    setPending(true);
    const failure = action === "clear" ? "clearHistory" : "downloadHistory";
    try {
      await history.ask({ _tag: "Storage", action });
      await refresh();
      try {
        await onCacheChanged(action, identity);
      } catch {
        errorToast.show(
          "refreshRepository",
          "Reopen the project to update it.",
        );
      }
    } catch {
      errorToast.show(failure);
    }
    setPending(false);
  }

  const exhausted =
    diagnostics?.usageBytes !== undefined &&
    diagnostics.quotaBytes !== undefined &&
    diagnostics.usageBytes >= diagnostics.quotaBytes;
  const storageUnavailable = snapshot.failure?._tag === "StorageUnavailable";
  return {
    snapshot,
    diagnostics,
    pending,
    error,
    refresh,
    manage,
    exhausted,
    storageUnavailable,
  };
}

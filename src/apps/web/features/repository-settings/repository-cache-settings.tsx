import { Button } from "#web/components/ui/button.tsx";
import { SettingsRow } from "#web/components/ui/settings-layout.tsx";
import {
  formatCacheSize,
  formatCommitCount,
} from "#web/features/history-storage/format-cache-size.ts";
import { useHistoryCacheManagement } from "#web/features/history-storage/use-history-cache-management.ts";

export function RepositoryCacheSettings(
  props: Parameters<typeof useHistoryCacheManagement>[0] & {
    readonly connected: boolean;
  },
) {
  const cache = useHistoryCacheManagement(props);
  const current = cache.diagnostics?.caches.find(
    ({ environmentId, repositoryId }) =>
      environmentId === props.identity.environmentId &&
      repositoryId === props.identity.repositoryId,
  );
  return (
    <>
      <SettingsRow
        title="Downloaded history"
        description={
          current === undefined
            ? cache.diagnostics === undefined
              ? "Reading storage…"
              : "No downloaded history"
            : formatCommitCount(current.commitCount)
        }
        {...(current === undefined
          ? {}
          : { value: formatCacheSize(current.estimatedBytes) })}
      >
        <Button
          size="sm"
          variant="outline"
          disabled={cache.pending || !props.connected}
          onClick={() => void cache.manage("rebuild")}
        >
          Download again
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label="Clear downloaded history"
          disabled={cache.pending}
          onClick={() => void cache.manage("clear")}
        >
          Clear
        </Button>
      </SettingsRow>
      {cache.exhausted || cache.storageUnavailable ? (
        <p
          role="alert"
          className="px-3 py-3 text-meta text-destructive sm:px-4"
        >
          {cache.exhausted
            ? "Browser storage is full."
            : "Browser storage is unavailable."}{" "}
          Clear unused history, then download it again.
        </p>
      ) : null}
      {cache.snapshot.failure !== undefined && !cache.storageUnavailable ? (
        <p
          role="alert"
          className="px-3 py-3 text-meta text-destructive sm:px-4"
        >
          {cache.snapshot.failure._tag === "Offline"
            ? "Reconnect to finish downloading the history."
            : "The history didn't finish downloading."}
        </p>
      ) : null}
      {cache.pending ? (
        <p
          role="status"
          className="px-3 py-3 text-meta text-muted-foreground sm:px-4"
        >
          Updating history storage…
        </p>
      ) : null}
      {cache.snapshot.synchronization === "syncing" ? (
        <p
          role="status"
          className="px-3 py-3 text-meta text-muted-foreground sm:px-4"
        >
          Downloading history · {formatCommitCount(cache.snapshot.commitCount)}
        </p>
      ) : null}
      {cache.error === undefined ? null : (
        <div
          role="alert"
          className="px-3 py-3 text-meta text-destructive sm:px-4"
        >
          {cache.error}
          <Button
            size="sm"
            variant="ghost"
            disabled={cache.pending}
            onClick={() => void cache.refresh()}
          >
            Retry
          </Button>
        </div>
      )}
    </>
  );
}

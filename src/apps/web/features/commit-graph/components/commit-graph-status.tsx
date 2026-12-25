import { useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  graphMetadataClassName,
  graphMetadataColumns,
  graphRowHeight,
} from "#web/features/commit-graph/layout/graph-geometry.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

const loadingRowIds = Array.from(
  { length: 12 },
  (_, index) => `commit-loading-row-${index}`,
);

export function CommitGraphLoading({ top }: { readonly top: number }) {
  return (
    <div
      aria-label="Loading commit history"
      className={`@container/graph pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden bg-repository ${graphMetadataClassName}`}
      role="status"
      style={{ top }}
    >
      {loadingRowIds.map((rowId) => (
        <div
          className="grid items-center"
          key={rowId}
          style={{
            gridTemplateColumns: `28px minmax(0, 1fr) ${graphMetadataColumns}`,
            height: graphRowHeight,
          }}
        >
          <span className="size-2 justify-self-center rounded-full bg-muted" />
          <span className="h-2 w-2/5 rounded-control bg-muted" />
          <span className="mx-3 h-2 rounded-control bg-muted @max-[640px]/graph:hidden" />
          <span className="mr-6 h-2 rounded-control bg-muted" />
          <span className="mr-6 h-2 rounded-control bg-muted @max-[760px]/graph:hidden" />
        </div>
      ))}
    </div>
  );
}

export function CommitGraphFailure({
  error,
  retry,
}: {
  readonly error: string;
  readonly retry: () => void;
}) {
  return (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center"
      role="alert"
    >
      <p className="m-0 max-w-md text-body text-muted-foreground">{error}</p>
      <Button
        className="text-control"
        onClick={retry}
        size="sm"
        variant="outline"
      >
        Retry
      </Button>
    </div>
  );
}

export function CommitGraphPaused({
  history,
}: {
  readonly history: RepositoryHistory;
}) {
  const errorToast = useErrorToast();
  const [rebuilding, setRebuilding] = useState(false);
  const rebuild = async () => {
    setRebuilding(true);
    try {
      await history.ask({ _tag: "Storage", action: "rebuild" });
    } catch {
      errorToast.show("downloadHistory");
    }
    setRebuilding(false);
  };
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="m-0 text-body text-muted-foreground" role="status">
        History cleared
      </p>
      <Button
        className="text-control"
        disabled={rebuilding}
        onClick={() => void rebuild()}
        size="sm"
        variant="outline"
      >
        Download again
      </Button>
    </div>
  );
}

export function CommitGraphPageRetry({
  error,
  retry,
}: {
  readonly error: string;
  readonly retry: () => void;
}) {
  return (
    <div className="flex h-9 items-center gap-3 px-3 text-body" role="alert">
      <span>{error}</span>
      <Button
        className="text-control"
        onClick={retry}
        size="xs"
        variant="outline"
      >
        Retry
      </Button>
    </div>
  );
}

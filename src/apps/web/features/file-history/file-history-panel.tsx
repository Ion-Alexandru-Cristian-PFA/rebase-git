import { skipToken } from "@tanstack/react-query";
import { Suspense, useState } from "react";
import type { CommitFile } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import {
  FileHistoryApi,
  type FileHistoryEntry,
  type FileHistory as FileHistoryPage,
  fileHistoryPage,
  maximumFileHistory,
} from "#contracts/file-history/file-history.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { lazyScreen } from "#web/components/ui/lazy-content.tsx";
import { QueryStatus } from "#web/components/ui/query-status.tsx";
import { copyCommitMenu } from "#web/features/clipboard/copy-commit-menu.ts";
import { CommitRefPill } from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import {
  RestoreConfirmation,
  useRestoreFiles,
} from "#web/features/commit-inspection/restore-files.tsx";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import { DiffLoading } from "#web/features/file-diff/diff-loading.tsx";
import { DiffWorkerPool } from "#web/features/file-diff/diff-worker-pool.tsx";
import { useDiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { useDiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { ListSplit } from "#web/features/file-diff/list-split.tsx";
import { isFileHistoryInput } from "#web/features/file-history/file-history.ts";
import { HistoryList } from "#web/features/file-history/file-history-list.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import {
  usePanelFeature,
  useShownFile,
} from "#web/features/workspace-panel/api.ts";
import {
  useEnvironmentQueries,
  useEnvironmentQuery,
} from "#web/platform/query/environment-query.ts";
import {
  type RepositoryScope,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

const CommitDiff = lazyScreen(
  () => import("#web/features/commit-inspection/commit-diff.tsx"),
);

export function FileHistoryPanel({
  onSelectCommit,
  onOpenDetails,
}: {
  readonly onSelectCommit?: (oid: string) => void;
  readonly onOpenDetails?: (oid: string) => void;
}) {
  const feature = usePanelFeature();
  const scope = useRepositoryScope();
  const input = isFileHistoryInput(feature?.input) ? feature.input : undefined;
  const [opening, setOpening] = useState({ input, count: 0 });
  if (opening.input !== input) setOpening({ input, count: opening.count + 1 });
  if (input === undefined || scope === undefined) return null;
  return (
    <DiffWorkerPool>
      <FileHistory
        key={opening.count}
        scope={scope}
        path={input.path}
        openedFrom={input.from}
        onSelectCommit={onSelectCommit}
        onOpenDetails={onOpenDetails}
      />
    </DiffWorkerPool>
  );
}

function FileHistory({
  scope,
  path,
  openedFrom,
  onSelectCommit,
  onOpenDetails,
}: {
  readonly scope: RepositoryScope;
  readonly path: string;
  readonly openedFrom: string | undefined;
  readonly onSelectCommit: ((oid: string) => void) | undefined;
  readonly onOpenDetails: ((oid: string) => void) | undefined;
}) {
  const feature = usePanelFeature();
  const head = useActiveHead();
  const active = feature?.active !== false;
  const target = {
    repositoryId: scope.repositoryId,
    worktreePath: scope.worktreePath,
  };
  const [chosen, setChosen] = useState<FileHistoryEntry>();
  const [paging, setPaging] = useState({
    head: head?.commit,
    from: openedFrom === undefined ? undefined : { oid: openedFrom, path },
    count: 1,
  });
  if (paging.head !== head?.commit)
    setPaging({
      head: head?.commit,
      from:
        chosen === undefined
          ? paging.from
          : { oid: chosen.oid, path: chosen.path },
      count: 1,
    });
  const changes = head === undefined ? "refs" : "none";
  const pageInput = (skip: number, revision = { oid: head?.commit, path }) => ({
    ...target,
    path: revision.path,
    ...(revision.oid === undefined ? {} : { head: revision.oid }),
    skip,
    limit: fileHistoryPage,
  });
  const first = useEnvironmentQuery(
    FileHistoryApi.read,
    {
      ...pageInput(0),
      ...(paging.from === undefined ? {} : { from: paging.from }),
    },
    { changes, enabled: active, keepPrevious: true },
  );
  const firstCount = first.data?.entries.length ?? 0;
  const root = first.data?.root ?? undefined;
  const branch = root === undefined ? head?.branch : undefined;
  const source = branch ?? (root?.oid ?? head?.commit)?.slice(0, 8);
  const rest = useEnvironmentQueries(
    FileHistoryApi.read,
    Array.from({ length: paging.count - 1 }, (_, page) =>
      pageInput(firstCount + page * fileHistoryPage, root),
    ),
    { changes, enabled: active && !first.isPlaceholderData },
  );
  const pages = [first, ...rest];
  const { entries, complete } = joinPages(pages);
  const loading =
    first.isPlaceholderData || pages.some((page) => page.data === undefined);
  const history = pages.find((page) => page.isError) ?? first;
  if (
    !loading &&
    chosen !== undefined &&
    !entries.some(({ oid }) => oid === chosen.oid)
  )
    setChosen(undefined);
  const entry =
    entries.find(({ oid }) => oid === (chosen?.oid ?? first.data?.start)) ??
    chosen ??
    entries[0];
  const diff = useDiffRead(
    CommitInspectionApi.inspectDiff,
    entry === undefined
      ? skipToken
      : {
          ...target,
          oid: entry.oid,
          ...(entry.parentOid === null ? {} : { parentOid: entry.parentOid }),
          path: entry.path,
          ...(entry.previousPath === null
            ? {}
            : { previousPath: entry.previousPath }),
        },
    { changes: "none", enabled: active },
  );
  const [preferences, choosePreferences] = useDiffPreferences();
  const restore = useRestoreFiles(
    target,
    entry === undefined
      ? undefined
      : {
          oid: entry.oid,
          parentOid: entry.parentOid,
          files: [commitFile(entry)],
        },
    scope.connected && scope.writable,
  );
  useShownFile(
    entry && {
      path: entry.path,
      revision: entry.oid,
      deleted: entry.status === "D",
    },
  );
  const errorToast = useErrorToast();
  const blame = useBlameAction();
  const select = (next: FileHistoryEntry) => {
    setChosen(next);
    onSelectCommit?.(next.oid);
  };
  const loadMore = () => {
    if (!complete && !loading && entries.length < maximumFileHistory)
      setPaging((current) => ({ ...current, count: current.count + 1 }));
  };
  const actionsFor = (row: FileHistoryEntry): readonly Action[] => [
    {
      id: "openDetails",
      label: "Open details",
      keys: shortcutKeys("openDetails"),
      enabled: onOpenDetails !== undefined,
      run: () => onOpenDetails?.(row.oid),
    },
    ...restore.actionsFor([row.path], row.path),
    ...blame(row.status === "D" ? [] : [row.path], row.oid),
    copyCommitMenu(row, errorToast),
  ];
  const latest = entries[0];
  return (
    <section
      aria-label="File history"
      className="flex h-full min-h-0 flex-col"
      data-diff-pane
    >
      <header className="flex h-9 shrink-0 items-center gap-2 border-border border-b px-3">
        <h2
          className={`min-w-0 flex-1 truncate text-left text-meta [direction:rtl] ${latest?.status === "D" ? "text-destructive line-through" : "text-muted-foreground"}`}
        >
          <bdi>{path}</bdi>
        </h2>
        {source === undefined ? null : (
          <CommitRefPill
            label={{
              name: source,
              type: branch === undefined ? "commit" : "branch",
            }}
          />
        )}
      </header>
      {history === undefined ||
      history.isError ||
      history.data === undefined ? (
        <QueryStatus
          error={history?.error ?? null}
          loading="Loading history…"
          onRetry={() => void history?.refetch()}
        />
      ) : entry === undefined ? (
        <p className="p-4 text-body text-muted-foreground">No commits.</p>
      ) : (
        <ListSplit
          id="file-history"
          handle="Resize commit list"
          list={
            <HistoryList
              entries={entries}
              active={entry}
              complete={complete}
              loading={loading}
              onSelect={select}
              onOpenDetails={onOpenDetails}
              onLoadMore={loadMore}
              actionsFor={actionsFor}
              onMenuClose={restore.endPreview}
            />
          }
        >
          <Suspense fallback={<DiffLoading />}>
            <CommitDiff
              key={entry.oid}
              file={commitFile(entry)}
              diff={diff}
              preview={false}
              preferences={preferences}
              choosePreferences={choosePreferences}
            />
          </Suspense>
        </ListSplit>
      )}
      <RestoreConfirmation restore={restore} />
    </section>
  );
}

function joinPages(
  pages: readonly { readonly data: FileHistoryPage | undefined }[],
) {
  const entries: FileHistoryEntry[] = [];
  for (const { data } of pages) {
    if (data === undefined) return { entries, complete: false };
    entries.push(...data.entries);
    if (data.complete) return { entries, complete: true };
  }
  return { entries, complete: false };
}

function commitFile(entry: FileHistoryEntry): CommitFile {
  return {
    path: entry.path,
    previousPath: entry.previousPath,
    status: entry.status,
    lines: entry.lines,
    lfs: false,
  };
}

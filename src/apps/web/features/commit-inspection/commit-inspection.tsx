import { IconCode, IconX } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import {
  type CommitInspection as CommitDetails,
  CommitInspectionApi,
  type InspectCommit,
  type InspectCommitDiff,
} from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { QueryStatus } from "#web/components/ui/query-status.tsx";
import { CommitFiles } from "#web/features/commit-inspection/commit-files.tsx";
import {
  type CommitFocus,
  type CommitMatch,
  commitInputOid,
  isCommitInput,
} from "#web/features/commit-inspection/commit-input.ts";
import { CommitMetadata } from "#web/features/commit-inspection/commit-metadata.tsx";
import {
  RestoreConfirmation,
  type RestorePreview,
  useRestoreFiles,
} from "#web/features/commit-inspection/restore-files.tsx";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import { DiffLoading } from "#web/features/file-diff/diff-loading.tsx";
import { DiffWorkerPool } from "#web/features/file-diff/diff-worker-pool.tsx";
import {
  type DiffPreferences,
  useDiffPreferences,
} from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { useDiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { usePathActions } from "#web/features/file-paths/path-actions.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { useSignatureCheck } from "#web/features/signature-verification/signature-status.tsx";
import {
  usePanelFeature,
  useShownFile,
} from "#web/features/workspace-panel/api.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

const loadCommitDiffs = () =>
  import("#web/features/commit-inspection/commit-diffs.tsx");
const CommitDiffs = lazy(loadCommitDiffs);

interface SelectedFile {
  readonly oid: string;
  readonly path: string;
  readonly focus: CommitFocus | undefined;
}

export function CommitInspection({
  scope,
  connected,
  writable,
  onOpenCommit,
}: {
  readonly onOpenCommit: (oid: string) => void;
  readonly scope: InspectionScope;
  readonly connected: boolean;
  readonly writable: boolean;
}) {
  const feature = usePanelFeature();
  const active = connected && feature?.active !== false;
  const input = isCommitInput(feature?.input) ? feature.input : undefined;
  const oid = commitInputOid(input);
  const inspection = useCommitInspection(scope, oid, active);
  const signature = useSignatureCheck(
    oid === undefined ? undefined : { ...scope, kind: "commit", object: oid },
    active,
  );
  useEffect(() => {
    loadCommitDiffs().catch(() => undefined);
  }, []);
  const pathActions = usePathActions(scope.worktreePath);
  const [widened, setWidened] = useState<unknown>();
  const opened =
    typeof input === "object" && "match" in input ? input.match : undefined;
  const match =
    opened?._tag === "Changes" && widened !== input ? opened : undefined;
  const [opening, setOpening] = useState({ opened, count: 0 });
  if (opening.opened !== opened)
    setOpening({
      opened,
      count: opening.count + (opened === undefined ? 0 : 1),
    });
  const focus =
    typeof input === "object" && "lines" in input ? input : undefined;
  const details = useMemo(
    () => narrowToMatch(inspection.data, match),
    [inspection.data, match],
  );
  const [selected, setSelected] = useState<SelectedFile>();
  const path =
    details === undefined ? null : selectedPath(details, selected, focus);
  const shownFile = details?.files.find((file) => file.path === path);
  useShownFile(
    details &&
      shownFile && {
        path: shownFile.path,
        revision: details.oid,
        deleted: shownFile.status === "D",
      },
  );
  const restore = useRestoreFiles(scope, details, connected && writable);
  const fileHistory = useFileHistoryAction();
  const blame = useBlameAction();
  const preview = useRestorePreview(scope, details, restore.preview, active);
  const [saved, savePreferences] = useDiffPreferences();
  const [filtering, setFiltering] = useState<number>();
  const searched =
    opened?._tag === "Changes"
      ? {
          text: opened.text,
          paths: opened.paths,
          preferences: {
            ...saved,
            hideWhitespace: filtering === opening.count,
          },
          choosePreferences: (next: DiffPreferences) => {
            setFiltering(next.hideWhitespace ? opening.count : undefined);
            savePreferences({ ...next, hideWhitespace: saved.hideWhitespace });
          },
        }
      : undefined;
  const select = (next: string) => {
    if (details !== undefined)
      setSelected({ oid: details.oid, path: next, focus });
  };
  const widen = () => {
    if (path !== null) select(path);
    setWidened(input);
  };
  const fileActions = (paths: readonly string[]) => {
    const deleted = new Set(
      details?.files
        .filter((file) => file.status === "D")
        .map((file) => file.path),
    );
    return details === undefined
      ? []
      : [
          ...fileHistory(paths, details.oid),
          ...blame(
            paths.filter((path) => !deleted.has(path)),
            details.oid,
          ),
          ...pathActions(
            paths,
            paths.every((path) => !deleted.has(path)),
          ),
        ];
  };
  const metadata = details && (
    <CommitMetadata
      key={details.oid}
      details={inspection.data ?? details}
      match={opened?._tag === "Message" ? opened : undefined}
      signature={details.oid === oid ? signature : undefined}
      onOpenCommit={onOpenCommit}
    />
  );
  const framed =
    useNewUi() && details !== undefined && details.files.length > 0;
  return (
    <section
      aria-label="Commit details"
      aria-busy={inspection.isFetching}
      className="flex h-full min-h-0 flex-col"
    >
      {!connected ? (
        <p role="status" className="p-3 text-body text-muted-foreground">
          Reconnect to inspect commits.
        </p>
      ) : null}
      <QueryStatus
        error={inspection.error}
        onRetry={() => void inspection.refetch()}
      />
      {details ? (
        <>
          {framed ? null : metadata}
          {details.truncated ? (
            <p role="status" className="p-3 text-meta text-muted-foreground">
              Not all files shown
            </p>
          ) : null}
          {details.files.length === 0 ? (
            <p className="p-4 text-body text-muted-foreground">
              No file changes.
            </p>
          ) : (
            <CommitFiles
              files={details.files}
              header={framed ? metadata : undefined}
              total={inspection.data?.files.length ?? details.files.length}
              opening={`${details.oid}:${opening.count}`}
              showAll={
                details.files.length <
                (inspection.data?.files.length ?? details.files.length)
                  ? widen
                  : undefined
              }
              path={path}
              lead={
                match === undefined ||
                details.files.length === 1 ? undefined : (
                  <MatchFilter
                    text={match.text}
                    shown={details.files.length}
                    total={inspection.data?.files.length ?? 0}
                    onClear={widen}
                  />
                )
              }
              select={select}
              preferences={saved}
              choosePreferences={savePreferences}
              actionsFor={(paths, anchor) => [
                ...restore.actionsFor(paths, anchor),
                ...fileActions(paths),
              ]}
              onMenuClose={restore.endPreview}
            >
              {(shown) => (
                <Suspense fallback={<DiffLoading />}>
                  <CommitDiffs
                    key={`${details.oid}:${details.parentOid}:${opening.count}`}
                    {...shown}
                    files={details.files}
                    path={path}
                    source={{
                      route: CommitInspectionApi.inspectDiff,
                      inputFor: (file) => commitDiffInput(scope, details, file),
                      enabled: active,
                    }}
                    menuFor={({ path }) =>
                      () => [
                        ...restore.actionsFor([path], path),
                        ...fileActions([path]),
                      ]}
                    onFileMenuClose={restore.endPreview}
                    preview={
                      restore.preview === undefined ? undefined : preview
                    }
                    focus={
                      focus?.oid === details.oid && focus.path === path
                        ? focus.lines
                        : undefined
                    }
                    searched={searched}
                    preferences={saved}
                    choosePreferences={savePreferences}
                  />
                </Suspense>
              )}
            </CommitFiles>
          )}
        </>
      ) : !inspection.isError ? (
        <p role="status" className="p-4 text-body text-muted-foreground">
          {inspection.isLoading ? "Loading commit…" : "Select a commit"}
        </p>
      ) : null}
      <RestoreConfirmation restore={restore} />
    </section>
  );
}

function narrowToMatch(
  details: CommitDetails | undefined,
  match: Extract<CommitMatch, { _tag: "Changes" }> | undefined,
) {
  if (details === undefined || match === undefined) return details;
  const files = details.files.filter((file) => match.paths.includes(file.path));
  return files.length === 0 ? details : { ...details, files };
}

function MatchFilter({
  text,
  shown,
  total,
  onClear,
}: {
  readonly text: string;
  readonly shown: number;
  readonly total: number;
  readonly onClear: () => void;
}) {
  return (
    <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-control bg-hover pr-0.5 pl-2 text-body">
      <IconCode
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 flex-1 truncate">{text}</span>
      {shown === total ? null : (
        <span className="shrink-0 text-muted-foreground">
          {shown} of {total} files
        </span>
      )}
      <Button
        aria-label="Clear search filter"
        className="shrink-0 text-muted-foreground"
        onClick={({ currentTarget }) => {
          const files = currentTarget.closest("section");
          flushSync(onClear);
          files
            ?.querySelector<HTMLElement>('[data-file-row][tabindex="0"]')
            ?.focus();
        }}
        size="icon-xs"
        variant="ghost"
      >
        <IconX aria-hidden="true" />
      </Button>
    </div>
  );
}

function selectedPath(
  details: CommitDetails,
  selected: SelectedFile | undefined,
  focus: CommitFocus | undefined,
) {
  const has = (path: string) =>
    details.files.some((file) => file.path === path);
  if (
    selected?.oid === details.oid &&
    selected.focus === focus &&
    has(selected.path)
  )
    return selected.path;
  if (focus?.oid === details.oid && has(focus.path)) return focus.path;
  return details.files[0]?.path ?? null;
}

export function CommitInspectionPanel({
  onOpenCommit,
}: {
  readonly onOpenCommit?: (oid: string) => void;
}) {
  const feature = usePanelFeature();
  const scope = feature?.scope;
  const environment = feature?.environment;
  if (scope === undefined || environment === undefined) {
    return (
      <p className="p-4 text-body text-muted-foreground">
        Reconnect to inspect commits.
      </p>
    );
  }
  return (
    <DiffWorkerPool>
      <CommitInspection
        scope={{
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
        }}
        connected={environment.connected}
        writable={environment.writable}
        onOpenCommit={
          onOpenCommit ??
          ((oid) =>
            feature?.dispatch({ type: "open", kind: "commit", input: oid }))
        }
      />
    </DiffWorkerPool>
  );
}

function commitDiffInput(
  { repositoryId, worktreePath }: InspectionScope,
  details: CommitDetails,
  { path, previousPath }: CommitDetails["files"][number],
): InspectCommitDiff {
  return {
    repositoryId,
    worktreePath,
    oid: details.oid,
    ...(details.parentOid === null ? {} : { parentOid: details.parentOid }),
    path,
    ...(previousPath == null ? {} : { previousPath }),
  };
}

function useRestorePreview(
  { repositoryId, worktreePath }: InspectionScope,
  details: CommitDetails | undefined,
  preview: RestorePreview | undefined,
  enabled: boolean,
) {
  return useDiffRead(
    CommitInspectionApi.previewRestore,
    details === undefined || preview === undefined
      ? skipToken
      : {
          repositoryId,
          worktreePath,
          oid: details.oid,
          ...(details.parentOid === null
            ? {}
            : { parentOid: details.parentOid }),
          ...preview,
        },
    { enabled, changes: "index" },
  );
}

type InspectionScope = Pick<InspectCommit, "repositoryId" | "worktreePath">;

function useCommitInspection(
  { repositoryId, worktreePath }: InspectionScope,
  oid: string | undefined,
  enabled: boolean,
) {
  return useEnvironmentQuery(
    CommitInspectionApi.inspect,
    oid === undefined ? skipToken : { repositoryId, worktreePath, oid },
    { enabled, changes: "none", keepPrevious: true },
  );
}

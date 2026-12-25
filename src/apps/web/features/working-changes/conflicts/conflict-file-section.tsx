import { IconAlertTriangle, IconCheck } from "@tabler/icons-react";
import { type MouseEvent, useRef, useState } from "react";
import type {
  ConflictFile,
  ConflictSides,
  WholeFileChoice,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import { MiddleCutName } from "#web/components/ui/middle-cut-name.tsx";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import {
  FileListSection,
  RowLead,
} from "#web/features/file-diff/file-list-section.tsx";
import {
  FlatFileName,
  fileName,
} from "#web/features/file-diff/file-row-name.tsx";
import {
  type ChangeTreeRow,
  fileFilter,
  nearestFile,
} from "#web/features/file-diff/file-tree.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { usePathActions } from "#web/features/file-paths/path-actions.ts";
import {
  ConfirmNotice,
  LostFiles,
} from "#web/features/notifications/persistent-notification.tsx";
import { sideName } from "#web/features/working-changes/conflicts/conflict-versions.tsx";
import type { ConflictRow } from "#web/features/working-changes/conflicts/use-conflicts.ts";
import type { MergeProgress } from "#web/features/working-changes/conflicts/use-merge-progress.ts";
import {
  choiceConfirmed,
  choiceLabel,
  choiceOrder,
  choiceQuestion,
} from "#web/features/working-changes/conflicts/whole-file-menu.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";

type ConflictTreeRow = ChangeTreeRow<ConflictRow>;

export type ConflictFileSectionView = Pick<
  WorkingChangesView,
  | "conflicts"
  | "preferences"
  | "selection"
  | "select"
  | "busy"
  | "loading"
  | "scope"
>;

export function ConflictFileSection({
  view,
  filter,
  writable,
  onOpen,
}: {
  readonly view: ConflictFileSectionView;
  readonly filter: string;
  readonly writable: boolean;
  readonly onOpen: () => void;
}) {
  const { conflicts } = view;
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string>(undefined);
  const [asked, setAsked] = useState<{
    readonly files: readonly ConflictRow[];
    readonly choice: WholeFileChoice;
    readonly among: string;
  }>();
  const pathActions = usePathActions(view.scope.worktreePath);
  const fileHistory = useFileHistoryAction();
  const blame = useBlameAction();
  if (conflicts.rows.length === 0) return null;
  const disabled = !writable || view.busy || view.loading;
  const shown = (path: string) => conflicts.selected?.path === path;
  const marked = conflicts.rows
    .map(({ path }) => path)
    .filter((path) => checked.has(path) && fileFilter(filter)(path));
  const several = marked.some(shown) ? marked : [];
  const among = [filter, ...several].join("\0");
  const chosen = (path: string) =>
    several.length > 1 ? several.includes(path) : shown(path);
  const open = (path: string) => {
    anchor.current = path;
    setChecked(new Set([path]));
    view.select({ section: "conflicts", path });
  };
  const extend = (
    row: ConflictTreeRow,
    { shiftKey }: Pick<MouseEvent, "shiftKey">,
    rows: readonly ConflictTreeRow[],
    index: number,
    focus?: (key: string) => void,
  ) => {
    const from = rows.findIndex(
      ({ key }) =>
        key ===
        ((several.length > 0 ? anchor.current : undefined) ??
          conflicts.selected?.path),
    );
    const show = (path: string) => view.select({ section: "conflicts", path });
    if (shiftKey && from >= 0) {
      const range = new Set(
        rows
          .slice(Math.min(from, index), Math.max(from, index) + 1)
          .flatMap(({ file, paths }) => (file ? paths : [])),
      );
      setChecked(range);
      if (range.has(row.key) && ![...range].some(shown)) show(row.key);
      return;
    }
    const next = new Set(
      several.length > 0 ? several : [conflicts.selected?.path ?? row.key],
    );
    if (next.has(row.key) && next.size > 1) next.delete(row.key);
    else next.add(row.key);
    const [only] = next;
    if (next.size === 1 && only !== undefined) return open(only);
    const nearest =
      shown(row.key) && !next.has(row.key)
        ? (nearestFile(rows, index, (path) => next.has(path)) ??
          rows.flatMap(({ paths }) => paths).find((path) => next.has(path)))
        : undefined;
    anchor.current = nearest ?? row.key;
    setChecked(next);
    if (nearest === undefined) return;
    show(nearest);
    if (rows.some(({ key }) => key === nearest)) focus?.(nearest);
  };
  const rowPaths = ({ key, paths }: ConflictTreeRow) =>
    several.includes(key) ? several : paths;
  const menu = (row: ConflictTreeRow): readonly Action[] => {
    const paths = rowPaths(row);
    const files = conflicts.rows.filter(({ path }) => paths.includes(path));
    const offered = choiceOrder.filter((choice) =>
      files.every(
        ({ file, rename }) =>
          rename === undefined && file?.choices.includes(choice),
      ),
    );
    const unfinished = files.find(
      ({ path }) => conflicts.progress.draft(path) !== undefined,
    );
    const onDisk = files.every(({ file }) => file?.kind !== "both-deleted");
    return [
      ...offered.map(
        (choice): Action => ({
          id: `keep.${choice}`,
          label: `${choiceLabel(choice, conflicts.sides)}…`,
          enabled: !disabled && unfinished === undefined,
          ...(unfinished === undefined
            ? {}
            : { reason: `Finish editing ${fileName(unfinished.path)}` }),
          group: "operation",
          run: () => setAsked({ files, choice, among }),
        }),
      ),
      ...fileHistory(paths),
      ...blame(onDisk ? paths : [], null),
      ...pathActions(row.file === undefined ? [row.key] : paths, onDisk),
    ];
  };
  const revisions = new Map(
    conflicts.rows.map(({ path, file }) => [path, file?.revision]),
  );
  const question = asked?.files.every(
    ({ path, file }) =>
      revisions.get(path) === file?.revision &&
      asked.among === among &&
      conflicts.progress.draft(path) === undefined,
  )
    ? asked
    : undefined;
  if (asked !== undefined && question === undefined) setAsked(undefined);
  const askedPaths = question?.files.map(({ path }) => path) ?? [];
  return (
    <>
      {question === undefined ? null : (
        <ConfirmNotice
          action={choiceConfirmed(question.choice)}
          disabled={disabled}
          onCancel={() => setAsked(undefined)}
          onConfirm={() => {
            setAsked(undefined);
            void conflicts.choose(askedPaths, question.choice);
          }}
          title={choiceQuestion(askedPaths, question.choice, conflicts.sides)}
        >
          {askedPaths.length === 1 ? null : (
            <LostFiles paths={askedPaths} count={askedPaths.length} />
          )}
        </ConfirmNotice>
      )}
      <FileListSection
        name="Conflicted files"
        title="Conflicted files"
        look={{
          Icon: IconAlertTriangle,
          className: "text-destructive",
        }}
        files={conflicts.rows}
        tree={view.preferences.tree}
        filter={filter}
        chosen={(row) => chosen(row.key)}
        current={(row) => shown(row.key)}
        menu={menu}
        onMenuOpen={(row) => {
          if (row.file !== undefined && !several.includes(row.key))
            open(row.key);
        }}
        targets={rowPaths}
        onMove={(row, event, rows, index) => {
          if (row.file === undefined) return;
          if (event.shiftKey) extend(row, event, rows, index);
          else open(row.key);
        }}
        onRowKey={(row, event) => {
          if (event.key === "Escape" && several.length > 1) {
            event.preventDefault();
            event.stopPropagation();
            open(conflicts.selected?.path ?? row.key);
          }
        }}
        onSelectAll={(paths, path) => {
          anchor.current = path;
          setChecked(new Set(paths));
          if (!shown(path)) view.select({ section: "conflicts", path });
        }}
      >
        {(row, { collapsed, focus, index, rows, toggle, tabIndex }) => {
          const conflict = row.file;
          if (conflict === undefined)
            return (
              <button
                type="button"
                data-file-row={row.key}
                tabIndex={tabIndex}
                className="flex h-full min-w-0 flex-1 items-center gap-2 text-left outline-none after:absolute after:inset-0"
                aria-label={`Folder ${row.key}`}
                aria-expanded={!collapsed.has(row.key)}
                onClick={() => toggle(row.key)}
              >
                <RowLead row={row} collapsed={collapsed} />
                <span className="truncate text-body">{row.name}/</span>
              </button>
            );
          const { path, file, rename } = conflict;
          const asking = conflicts.confirming === path && !shown(path);
          const { tree } = view.preferences;
          const state =
            file === undefined ? null : (
              <span
                id={stateId(path)}
                className="ml-auto min-w-0 max-w-[45%] shrink-0 truncate pr-1 text-meta text-muted-foreground"
              >
                {rename === undefined
                  ? conflictLabel(
                      file,
                      conflicts.sides,
                      conflicts.progress.of(path),
                    )
                  : "both renamed"}
              </span>
            );
          return (
            <>
              <button
                type="button"
                data-file-row={row.key}
                tabIndex={tabIndex}
                className="flex h-full min-w-20 flex-1 items-center gap-2 text-left outline-none after:absolute after:inset-0"
                aria-describedby={file ? stateId(path) : undefined}
                aria-label={`Conflict ${path}`}
                aria-pressed={chosen(path)}
                aria-current={shown(path) ? "true" : undefined}
                onClick={(event) => {
                  if (event.shiftKey || event.ctrlKey || event.metaKey) {
                    extend(row, event, rows, index, focus);
                    return;
                  }
                  open(path);
                  onOpen();
                }}
              >
                <RowLead row={row} collapsed={collapsed} />
                {tree ? (
                  <MiddleCutName
                    name={row.name}
                    className="text-sidebar-accent-foreground"
                  />
                ) : (
                  <FlatFileName
                    path={path}
                    className="text-sidebar-accent-foreground"
                    counts={asking ? null : state}
                  />
                )}
                {tree && !asking ? state : null}
              </button>
              {asking ? (
                <Confirmation
                  title="Conflict markers remain"
                  action="Mark resolved anyway"
                  busy={view.busy}
                  disabled={disabled}
                  onCancel={conflicts.cancel}
                  onConfirm={() => void conflicts.resolve(path, true)}
                  className="z-1 min-w-0 flex-nowrap"
                />
              ) : rename === undefined && file?.openRegions === 0 ? (
                <Button
                  className="z-1"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Mark ${path} resolved`}
                  tabIndex={tabIndex}
                  disabled={
                    disabled || conflicts.progress.draft(path) !== undefined
                  }
                  onClick={() => void conflicts.resolve(path, false)}
                >
                  <IconCheck />
                </Button>
              ) : null}
            </>
          );
        }}
      </FileListSection>
    </>
  );
}

function stateId(path: string) {
  return `conflict-state-${encodeURIComponent(path)}`;
}

function conflictLabel(
  file: ConflictFile,
  sides: ConflictSides | undefined,
  progress: MergeProgress | undefined,
) {
  const { openRegions } = file;
  if (openRegions > 0)
    return progress !== undefined && progress.steps.length > 0
      ? `${openRegions} left`
      : openRegions === 1
        ? "1 conflict"
        : `${openRegions} conflicts`;
  if (progress !== undefined) return null;
  if (file.stages.some((stage) => stage.binary)) return "binary";
  switch (file.kind) {
    case "both-modified":
      return "both changed";
    case "both-added":
      return "both added";
    case "both-deleted":
      return "both deleted";
    case "deleted-in-current":
      return `deleted in ${sideName(sides, "current")}`;
    case "deleted-in-incoming":
      return `deleted in ${sideName(sides, "incoming")}`;
    case "added-in-current":
      return `added in ${sideName(sides, "current")}`;
    case "added-in-incoming":
      return `added in ${sideName(sides, "incoming")}`;
  }
}

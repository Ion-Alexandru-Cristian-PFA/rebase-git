import {
  IconCircleCheck,
  IconMinus,
  IconPencil,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useMemo } from "react";
import type {
  ChangeSection,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import {
  FileListSection,
  RowLead,
  type SectionLook,
} from "#web/features/file-diff/file-list-section.tsx";
import {
  FileRowName,
  LineCounts,
} from "#web/features/file-diff/file-row-name.tsx";
import { fileFilter } from "#web/features/file-diff/file-tree.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import {
  LockMark,
  missingReason,
  UnlockConfirmation,
  useLargeFiles,
} from "#web/features/large-files/large-files.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { StashNameField } from "#web/features/stashes/stash-name-field.tsx";
import {
  newStashAction,
  type StashSelection,
  useStashCommands,
  useStashMenu,
} from "#web/features/stashes/stashes.ts";
import {
  type CheckedFiles,
  useChangeRowSelection,
} from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { useRefocus } from "#web/lib/focus.ts";
import { useWorktreeState } from "#web/platform/query/repository-scope.tsx";

export type ChangeFileSectionView = Pick<
  WorkingChangesView,
  | "changes"
  | "preferences"
  | "selection"
  | "select"
  | "busy"
  | "loading"
  | "ignore"
  | "scope"
  | "discardBlocked"
>;

export const changeSectionLooks: Record<ChangeSection, SectionLook> = {
  unstaged: {
    Icon: IconPencil,
    className: "text-warning",
  },
  staged: {
    Icon: IconCircleCheck,
    className: "text-success",
  },
};

export const changeSectionLabels: Record<ChangeSection, string> = {
  unstaged: "Unstaged",
  staged: "Staged",
};

export function ChangeCount({
  section,
  count,
}: {
  readonly section: ChangeSection;
  readonly count: number;
}) {
  if (count === 0) return null;
  const { Icon, className } = changeSectionLooks[section];
  return (
    <span className={`flex items-center gap-0.5 tabular-nums ${className}`}>
      <Icon aria-hidden="true" className="size-3.5" />
      {count}
    </span>
  );
}

export function ChangeFileSection({
  view,
  section,
  checkedFiles,
  filter,
  writable,
  act,
}: {
  readonly view: ChangeFileSectionView;
  readonly section: ChangeSection;
  readonly checkedFiles: CheckedFiles;
  readonly filter: string;
  readonly writable: boolean;
  readonly act: ChangeAction;
}) {
  const { changes, preferences, busy, loading } = view;
  const files = changes?.[section] ?? [];
  const byPath = useMemo(
    () => new Map(files.map((file) => [file.path, file])),
    [files],
  );
  const rowSelection = useChangeRowSelection(view, section, checkedFiles);
  const { checked } = rowSelection;
  const matches = fileFilter(filter);
  const shown = files.map((file) => file.path).filter(matches);
  const selected = shown.filter((path) => checked.has(path));
  const targets = (row: { readonly paths: readonly string[] }) =>
    row.paths.every((path) => checked.has(path)) ? selected : row.paths;
  const actOn = (
    chosen: typeof action | "discard",
    paths: readonly string[],
    from = paths[0] ?? "",
    order: readonly string[] = shown,
  ) =>
    act(
      chosen,
      section,
      { _tag: "Files", paths },
      focusAfterFiles(section, order, paths, from),
    );
  const disabled = !writable || busy || loading;
  const discardDisabled = disabled || view.discardBlocked !== undefined;
  const label = changeSectionLabels[section];
  const action = section === "unstaged" ? "stage" : "unstage";
  const actionLabel = section === "unstaged" ? "Stage" : "Unstage";
  const ActionIcon = section === "unstaged" ? IconPlus : IconMinus;
  const newUi = useNewUi();
  const stashBlocked =
    view.discardBlocked ?? (view.scope.amend ? "Amend is on" : undefined);
  const [stashing, setStashing] = useWorktreeState<
    StashSelection & Pick<RepositoryChanges, "head" | "checkout">
  >();
  if (
    stashing !== undefined &&
    (stashBlocked !== undefined ||
      (changes !== undefined &&
        !loading &&
        (changes.head !== stashing.head ||
          changes.checkout !== stashing.checkout)))
  )
    setStashing(undefined);
  useRefocus(stashing, () =>
    document.getElementById(headerId(section))?.focus(),
  );
  const startStash = (selection: StashSelection) => {
    if (changes !== undefined)
      setStashing({
        ...selection,
        head: changes.head,
        checkout: changes.checkout,
      });
  };
  const stashMenu = useStashMenu(startStash);
  const stashCommands = useStashCommands();
  const fileHistory = useFileHistoryAction();
  const blame = useBlameAction();
  const statusOf = (path: string) => byPath.get(path)?.status;
  const stashable = (paths: readonly string[]): StashSelection | undefined =>
    changes === undefined ||
    disabled ||
    stashBlocked !== undefined ||
    paths.length === 0 ||
    !paths.every((path) => {
      const status = statusOf(path);
      return status !== undefined && status !== "U";
    })
      ? undefined
      : { revision: changes.revision, section, paths };
  const committed = (paths: readonly string[]) =>
    paths.filter((path) => {
      const status = statusOf(path);
      return status !== undefined && status !== "?" && status !== "A";
    });
  const largeFiles = useLargeFiles(files);
  const lfsReason = (paths: readonly string[]) =>
    largeFiles.blocked(paths) ? { reason: missingReason } : {};
  const rowActions = (
    paths: readonly string[],
    ignored: readonly string[],
  ): readonly Action[] => {
    const blocked = largeFiles.blocked(paths);
    const tracked = committed(paths);
    return [
      {
        id: action,
        label: actionLabel,
        enabled: !disabled && (action === "unstage" || !blocked),
        ...(action === "stage" ? lfsReason(paths) : {}),
        run: () => actOn(action, paths),
      },
      ...(changes?.head == null
        ? []
        : [stashMenu(stashable(paths), stashBlocked)]),
      ...fileHistory(tracked),
      ...blame(
        tracked.filter((path) => statusOf(path) !== "D"),
        null,
      ),
      view.ignore.actionFor(ignored, !disabled),
      ...largeFiles.actions(paths),
      {
        id: "discard",
        label:
          paths.length === 1
            ? "Discard 1 file"
            : `Discard ${paths.length} files`,
        enabled: !discardDisabled && !blocked,
        ...lfsReason(paths),
        ...(view.discardBlocked === undefined
          ? {}
          : { reason: view.discardBlocked }),
        group: "delete",
        run: () => actOn("discard", paths),
      },
    ];
  };
  const allAction: Action = {
    id: `${action}-all`,
    label: filter
      ? `${actionLabel} ${shown.length} shown`
      : `${actionLabel} all`,
    enabled:
      !disabled &&
      shown.length > 0 &&
      (action === "unstage" || !largeFiles.blocked(shown)),
    run: () =>
      act(
        action,
        section,
        filter ? { _tag: "Files", paths: shown } : { _tag: "All" },
        [headerId(section)],
      ),
  };
  const stashAll = newStashAction(
    stashable(shown),
    stashCommands,
    startStash,
    stashBlocked,
  );
  return (
    <FileListSection
      name={`${label} files`}
      title={label}
      look={changeSectionLooks[section]}
      grow={section === "unstaged"}
      headerId={headerId(section)}
      files={files}
      tree={preferences.tree}
      filter={filter}
      menu={(row) => {
        if (row.file === undefined)
          return rowActions(filter ? row.paths.filter(matches) : row.paths, [
            row.key,
          ]);
        const paths = targets(row);
        return rowActions(paths, paths);
      }}
      chosen={rowSelection.pressed}
      current={rowSelection.current}
      folder={rowSelection.folder}
      headerMenu={[allAction]}
      headerActions={
        newUi && files.length > 0 ? (
          <div className="ml-auto flex shrink-0 gap-0.5">
            {section === "unstaged" && changes?.head != null ? (
              <Button
                aria-label={filter ? undefined : "Stash unstaged files"}
                size="xs"
                variant="ghost"
                disabled={!stashAll.enabled}
                onClick={stashAll.run}
              >
                {filter ? `Stash ${shown.length} shown` : "Stash"}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              disabled={!allAction.enabled}
              onClick={allAction.run}
            >
              {allAction.label}
            </Button>
          </div>
        ) : null
      }
      notice={(open) => (
        <>
          {stashing === undefined ? null : (
            <StashNameField
              commands={stashCommands}
              onDone={() => setStashing(undefined)}
              selection={stashing}
            />
          )}
          {open && section === "staged" && changes?.renamesLimited ? (
            <p
              role="status"
              className="shrink-0 px-3 py-1.5 text-meta text-muted-foreground"
            >
              Renames not detected: too many changed files.
            </p>
          ) : null}
        </>
      )}
      footer={(open) => (
        <>
          <UnlockConfirmation unlocking={largeFiles.unlocking} />
          {open && selected.length > 1 ? (
            <div className="flex shrink-0 flex-wrap items-center gap-1 border-border border-t p-1.5">
              <span className="mr-auto text-meta text-muted-foreground">
                {selected.length} selected
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={discardDisabled || largeFiles.blocked(selected)}
                onClick={() => actOn("discard", selected)}
              >
                Discard
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={
                  disabled ||
                  (action === "stage" && largeFiles.blocked(selected))
                }
                onClick={() => actOn(action, selected)}
              >
                {actionLabel}
              </Button>
            </div>
          ) : null}
        </>
      )}
    >
      {(row, { rows, index, collapsed, toggle }) => {
        const isFolder = row.file === undefined;
        const previousPath = row.file?.previousPath ?? null;
        const status = row.file?.status;
        const held = row.file ? largeFiles.lockOf(row.key) : undefined;
        const paths = targets(row);
        const several = paths.length > 1;
        const target = several ? `${paths.length} selected files` : row.key;
        const blocked = largeFiles.blocked(paths);
        const actOnRow = (chosen: typeof action | "discard") =>
          actOn(
            chosen,
            paths,
            row.key,
            rows.flatMap(({ file }) => (file ? [file.path] : [])),
          );
        return (
          <>
            <button
              type="button"
              id={isFolder ? undefined : rowId(section, row.key)}
              className="flex h-full min-w-0 flex-1 items-center gap-2 text-left outline-none"
              aria-label={`${isFolder ? "Folder" : label} ${row.key}${previousPath ? ` renamed from ${previousPath}` : ""}`}
              aria-expanded={isFolder ? !collapsed.has(row.key) : undefined}
              aria-pressed={rowSelection.pressed(row)}
              aria-current={rowSelection.current(row) ? "true" : undefined}
              aria-describedby={
                status !== undefined && status !== "U"
                  ? statusId(section, row.key)
                  : undefined
              }
              onContextMenu={() => rowSelection.menuOpened(row)}
              onKeyDown={(event) => {
                if (!isFolder) return;
                const closed = collapsed.has(row.key);
                if (
                  (event.key === "ArrowLeft" && !closed) ||
                  (event.key === "ArrowRight" && closed)
                ) {
                  event.preventDefault();
                  toggle(row.key);
                }
              }}
              onClick={(event) => rowSelection.click(row, event, rows, index)}
            >
              <RowLead
                row={row}
                collapsed={collapsed}
                onToggle={isFolder ? () => toggle(row.key) : undefined}
              />
              <FileRowName
                row={row}
                tree={preferences.tree}
                statusId={statusId(section, row.key)}
              />
            </button>
            {row.file ? (
              <span className="relative flex shrink-0 items-center justify-end">
                <span className="transition-opacity group-has-[:focus-visible]:opacity-0 group-hover:opacity-0">
                  {held === undefined ? (
                    <LineCounts lines={row.file.lines} />
                  ) : (
                    <LockMark lock={held} />
                  )}
                </span>
                <span className="absolute right-0 flex items-center opacity-0 group-has-[:focus-visible]:opacity-100 group-hover:opacity-100">
                  <Button
                    variant="ghost"
                    size={several ? "xs" : "icon-xs"}
                    aria-label={`Discard ${several ? "" : `${label.toLowerCase()} `}${target}`}
                    disabled={discardDisabled || blocked}
                    onClick={() => actOnRow("discard")}
                  >
                    <IconTrash />
                    {several ? paths.length : null}
                  </Button>
                  <Button
                    variant="ghost"
                    size={several ? "xs" : "icon-xs"}
                    aria-label={`${actionLabel} ${target}`}
                    disabled={disabled || (action === "stage" && blocked)}
                    onClick={() => actOnRow(action)}
                  >
                    <ActionIcon />
                    {several ? paths.length : null}
                  </Button>
                </span>
              </span>
            ) : null}
          </>
        );
      }}
    </FileListSection>
  );
}

function headerId(section: ChangeSection) {
  return `change-section-${section}`;
}

function rowId(section: ChangeSection, path: string) {
  return `change-row-${section}-${encodeURIComponent(path)}`;
}

export function focusAfterFiles(
  section: ChangeSection,
  order: readonly string[],
  paths: readonly string[],
  from: string,
) {
  const acted = new Set(paths);
  const stays = (path: string) => !acted.has(path);
  const index = Math.max(order.indexOf(from), 0);
  const next = order.slice(index).find(stays);
  const previous = order.slice(0, index).findLast(stays);
  return [
    rowId(section, from),
    ...(next === undefined ? [] : [rowId(section, next)]),
    ...(previous === undefined ? [] : [rowId(section, previous)]),
    headerId(section),
  ];
}

function statusId(section: ChangeSection, path: string) {
  return `change-status-${section}-${encodeURIComponent(path)}`;
}

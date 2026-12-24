import { IconCircleCheck, IconPencil } from "@tabler/icons-react";
import { type KeyboardEvent, useMemo, useRef } from "react";
import type {
  ChangeSection,
  ChangeSelection,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type Action,
  keyAction,
  runAction,
} from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import {
  FileListSection,
  type SectionLook,
} from "#web/features/file-diff/file-list-section.tsx";
import { fileFilter } from "#web/features/file-diff/file-tree.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { usePathActions } from "#web/features/file-paths/path-actions.ts";
import {
  missingReason,
  UnlockConfirmation,
  useLargeFiles,
} from "#web/features/large-files/large-files.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import {
  isShortcut,
  shortcutKeys,
} from "#web/features/shortcuts/shortcuts.tsx";
import { StashNameField } from "#web/features/stashes/stash-name-field.tsx";
import {
  newStashAction,
  type StashSelection,
  useStashCommands,
  useStashMenu,
} from "#web/features/stashes/stashes.ts";
import {
  ChangeFileRow,
  changeSectionLabels,
  focusAfterFiles,
  headerId,
  rowId,
} from "#web/features/working-changes/components/change-file-row.tsx";
import { DiscardButton } from "#web/features/working-changes/components/hunk-actions.tsx";
import {
  type ChangeRow,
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
  onOpen,
  writable,
  act,
}: {
  readonly view: ChangeFileSectionView;
  readonly section: ChangeSection;
  readonly checkedFiles: CheckedFiles;
  readonly filter: string;
  readonly onOpen: () => void;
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
  const rowPaths = (row: ChangeRow) => {
    if (row.file === undefined) return row.paths.filter(matches);
    return checked.has(row.key) ? selected : row.paths;
  };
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
  const actOnRow = (
    chosen: typeof action | "discard",
    row: ChangeRow,
    paths: readonly string[],
    rows: readonly ChangeRow[],
    follow: boolean,
  ) => {
    const order = rows.flatMap(({ key, file }) =>
      file || key === row.key ? [key] : [],
    );
    followFocus.current = follow
      ? focusAfterFiles(section, order, paths, row.key)
      : [];
    return actOn(chosen, paths, row.key, order);
  };
  const followFocus = useRef<readonly string[]>([]);
  const disabled = !writable || busy || loading;
  const discardDisabled = disabled || view.discardBlocked !== undefined;
  const label = changeSectionLabels[section];
  const action = section === "unstaged" ? "stage" : "unstage";
  const actionLabel = section === "unstaged" ? "Stage" : "Unstage";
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
  const pathActions = usePathActions(view.scope.worktreePath);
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
  const stashEverything = ({
    revision,
    unstaged,
    staged,
  }: RepositoryChanges) =>
    disabled || stashBlocked !== undefined
      ? undefined
      : {
          revision,
          section: "all" as const,
          paths: [...new Set([...unstaged, ...staged].map(({ path }) => path))],
        };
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
    named: readonly string[],
    run: (chosen: typeof action | "discard") => unknown,
  ): readonly Action[] => {
    const blocked = largeFiles.blocked(paths);
    const tracked = committed(paths);
    return [
      {
        id: action,
        label: actionLabel,
        enabled: !disabled && (action === "unstage" || !blocked),
        ...(action === "stage" ? lfsReason(paths) : {}),
        keys: shortcutKeys("stage"),
        run: () => void run(action),
      },
      ...(changes?.head == null
        ? []
        : [stashMenu(stashable(paths), stashBlocked)]),
      ...fileHistory(tracked),
      ...blame(
        tracked.filter((path) => statusOf(path) !== "D"),
        null,
      ),
      view.ignore.actionFor(named, !disabled),
      ...pathActions(
        named.map((path) => path.replace(/\/$/, "")),
        paths.some((path) => statusOf(path) !== "D"),
      ),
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
        keys: shortcutKeys("discard"),
        run: () => void run("discard"),
      },
    ];
  };
  const menu = (row: ChangeRow) => {
    const paths = rowPaths(row);
    return rowActions(
      paths,
      row.file === undefined ? [row.key] : paths,
      (chosen) => actOn(chosen, paths),
    );
  };
  const handleRowKey = (
    row: ChangeRow,
    event: KeyboardEvent<HTMLElement>,
    rows: readonly ChangeRow[],
  ) => {
    const modified = event.ctrlKey || event.metaKey;
    if (isShortcut("selectAll", event)) {
      event.preventDefault();
      rowSelection.checkAll(shown);
      return;
    }
    if (modified || event.shiftKey) return;
    if (event.key === "Escape" && checked.size > 1) {
      event.preventDefault();
      event.stopPropagation();
      rowSelection.open(row);
      return;
    }
    const paths = rowPaths(row);
    const chosen = keyAction(
      rowActions(paths, [row.key], (chosen) =>
        actOnRow(chosen, row, paths, rows, true),
      ),
      event,
    );
    if (chosen === undefined) return;
    event.preventDefault();
    if (!event.repeat) runAction(chosen);
  };
  const everything: ChangeSelection = filter
    ? { _tag: "Files", paths: shown }
    : { _tag: "All" };
  const discardAll: Action = {
    id: "discard-all",
    label: filter ? `Discard ${shown.length} shown` : "Discard all",
    enabled: !discardDisabled && shown.length > 0 && !largeFiles.blocked(shown),
    ...lfsReason(shown),
    ...(view.discardBlocked === undefined
      ? {}
      : { reason: view.discardBlocked }),
    group: "delete",
    run: () => void act("discard", section, everything, [headerId(section)]),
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
    run: () => void act(action, section, everything, [headerId(section)]),
  };
  const stashAction = (
    label: string,
    selection: StashSelection | undefined,
  ) => ({
    ...newStashAction(selection, stashCommands, startStash, stashBlocked),
    id: label,
    label,
  });
  const bothSides =
    changes !== undefined &&
    changes.unstaged.length > 0 &&
    changes.staged.length > 0;
  const stashActions =
    changes?.head == null
      ? []
      : filter
        ? [stashAction(`Stash ${shown.length} shown`, stashable(shown))]
        : bothSides
          ? [
              stashAction("Stash all", stashEverything(changes)),
              stashAction(`Stash ${section}`, stashable(shown)),
            ]
          : [stashAction("Stash all", stashable(shown))];
  const [stashAll] = stashActions;
  return (
    <FileListSection
      name={`${label} files`}
      title={label}
      look={changeSectionLooks[section]}
      headerId={headerId(section)}
      files={files}
      tree={preferences.tree}
      filter={filter}
      menu={menu}
      onMove={rowSelection.move}
      onRowKey={handleRowKey}
      chosen={rowSelection.pressed}
      current={rowSelection.current}
      folder={rowSelection.folder}
      headerMenu={[allAction, ...stashActions, discardAll]}
      headerActions={
        newUi && files.length > 0 ? (
          <div className="ml-auto flex shrink-0 gap-0.5">
            {stashAll !== undefined &&
            !view.scope.amend &&
            (section === "unstaged" || !bothSides) ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={!stashAll.enabled}
                onClick={stashAll.run}
              >
                {stashAll.label}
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
              <DiscardButton
                size="xs"
                disabled={discardDisabled || largeFiles.blocked(selected)}
                onDiscard={() => actOn("discard", selected)}
              >
                Discard
              </DiscardButton>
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
      {(row, context) => {
        const paths = rowPaths(row);
        const blocked = largeFiles.blocked(paths);
        return (
          <ChangeFileRow
            row={row}
            section={section}
            context={context}
            tree={preferences.tree}
            paths={paths}
            lock={row.file ? largeFiles.lockOf(row.key) : undefined}
            pressed={rowSelection.pressed(row)}
            current={rowSelection.current(row)}
            disabled={disabled || (action === "stage" && blocked)}
            discardDisabled={discardDisabled || blocked}
            onAct={(chosen) =>
              actOnRow(
                chosen,
                row,
                paths,
                context.rows,
                rowSelection.current(row),
              )
            }
            onClick={(event) => {
              const plain = !(event.metaKey || event.ctrlKey || event.shiftKey);
              if (event.detail === 2 && plain) {
                if (row.file === undefined) context.toggle(row.key);
                else if (!disabled && !(action === "stage" && blocked))
                  void actOnRow(action, row, row.paths, context.rows, true);
                return;
              }
              rowSelection.click(row, event, context.rows, context.index);
              if (plain) onOpen();
            }}
            onContextMenu={() => rowSelection.menuOpened(row)}
            onFocus={() => {
              if (!followFocus.current.includes(rowId(section, row.key)))
                return;
              followFocus.current = [];
              rowSelection.open(row);
            }}
          />
        );
      }}
    </FileListSection>
  );
}

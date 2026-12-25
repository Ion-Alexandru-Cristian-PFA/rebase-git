import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  ChangeSection,
  ChangeSelection,
  ViewedChange,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ResolvedConflict } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import {
  type Action,
  keyAction,
  runAction,
} from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { type Listed, useCommands } from "#web/features/commands/commands.ts";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import { FileListSection } from "#web/features/file-diff/file-list-section.tsx";
import { fileFilter } from "#web/features/file-diff/file-tree.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { usePathActions } from "#web/features/file-paths/path-actions.ts";
import {
  missingReason,
  UnlockConfirmation,
  useLargeFiles,
} from "#web/features/large-files/large-files.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import {
  type StashSelection,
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
import { RestoreQuestion } from "#web/features/working-changes/conflicts/resolved-file-section.tsx";
import {
  type ChangeRow,
  type CheckedFiles,
  useChangeRowSelection,
} from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import type { NamingStash } from "#web/features/working-changes/hooks/use-naming-stash.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { currentFileWanted } from "#web/features/working-changes/show-change.ts";
import { useShowPanel } from "#web/features/workspace-panel/api.ts";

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
  | "conflicts"
  | "stageFirst"
>;

export function ChangeCount({
  section,
  count,
}: {
  readonly section: ChangeSection;
  readonly count: number;
}) {
  if (count === 0) return null;
  return (
    <span className="tabular-nums whitespace-nowrap text-muted-foreground">
      {count} {section}
    </span>
  );
}

export function ChangeFileSection({
  view,
  section,
  checkedFiles,
  filter,
  stash,
  onOpen,
  writable,
  act,
  read,
  dock,
}: {
  readonly dock: HTMLElement | null;
  readonly read: ViewedChange | null;
  readonly view: ChangeFileSectionView;
  readonly section: ChangeSection;
  readonly checkedFiles: CheckedFiles;
  readonly filter: string;
  readonly stash: NamingStash;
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
  const markedElsewhere =
    checkedFiles.checked[section === "staged" ? "unstaged" : "staged"].size > 1;
  const matches = fileFilter(filter);
  const shown = files.map((file) => file.path).filter(matches);
  const selected = shown.filter((path) => checked.has(path));
  const marked =
    selected.length > 0 ? selected : shown.filter(rowSelection.marks);
  const pressed = (row: ChangeRow) =>
    selected.length === 0 && !markedElsewhere
      ? rowSelection.current(row)
      : checked.has(row.key);
  const rowPaths = (row: ChangeRow) => {
    return row.file !== undefined && checked.has(row.key)
      ? selected
      : row.paths;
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
    const elsewhere =
      row.file === undefined &&
      !row.paths.every((path) => paths.includes(path));
    const from = (elsewhere ? paths[0] : undefined) ?? row.key;
    followFocus.current = follow
      ? focusAfterFiles(section, order, paths, from)
      : [];
    return actOn(chosen, paths, from, order);
  };
  const [restoring, setRestoring] = useState<ResolvedConflict>();
  const resolved = section === "staged" ? view.conflicts.resolved : [];
  const restoreOf = (path: string) => {
    const conflict = resolved.find((file) => file.path === path);
    return conflict && (() => setRestoring(conflict));
  };
  const question = resolved.find(
    ({ path, revision }) =>
      restoring?.path === path && restoring.revision === revision,
  );
  const followFocus = useRef<readonly string[]>([]);
  const disabled = !writable || busy || loading;
  const discardDisabled = disabled || view.discardBlocked !== undefined;
  const label = changeSectionLabels[section];
  const action = section === "unstaged" ? "stage" : "unstage";
  const actionLabel = section === "unstaged" ? "Stage" : "Unstage";
  const newUi = useNewUi();
  const stashMenu = useStashMenu(stash.start);
  const pathActions = usePathActions(view.scope.worktreePath);
  const fileHistory = useFileHistoryAction();
  const blame = useBlameAction();
  const statusOf = (path: string) => byPath.get(path)?.status;
  const stashable = (paths: readonly string[]): StashSelection | undefined =>
    changes === undefined ||
    !stash.ready ||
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
    named: readonly string[],
    run: (chosen: typeof action | "discard") => unknown,
  ): readonly Action[] => {
    const blocked = largeFiles.blocked(paths);
    const tracked = committed(paths);
    const restore = paths.length === 1 ? restoreOf(paths[0] ?? "") : undefined;
    return [
      {
        id: action,
        label: actionLabel,
        enabled: !disabled && (action === "unstage" || !blocked),
        ...(action === "stage" ? lfsReason(paths) : {}),
        group: "operation",
        keys: shortcutKeys("stage"),
        run: () => void run(action),
      },
      ...(restore === undefined
        ? []
        : [
            {
              id: "restore-conflict",
              label: "Restore conflict…",
              group: "operation" as const,
              enabled: !disabled,
              run: restore,
            },
          ]),
      ...(changes?.head == null || view.discardBlocked !== undefined
        ? []
        : [stashMenu(stashable(paths), stash.blocked)]),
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
      ...(view.discardBlocked === undefined
        ? [
            {
              id: "discard",
              label: "Discard",
              enabled: !discardDisabled && !blocked,
              ...lfsReason(paths),
              group: "delete" as const,
              keys: shortcutKeys("discard"),
              run: () => void run("discard"),
            },
          ]
        : []),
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
    revealTarget: () => boolean,
  ) => {
    const modified = event.ctrlKey || event.metaKey;
    if (modified || event.shiftKey) return;
    if (event.key === "Escape" && selected.length > 1) {
      event.preventDefault();
      event.stopPropagation();
      rowSelection.open(row);
      return;
    }
    const paths = marked.length > 0 ? marked : row.paths;
    const chosen = keyAction(
      rowActions(paths, [row.key], (chosen) =>
        actOnRow(chosen, row, paths, rows, true),
      ),
      event,
    );
    if (chosen === undefined) return;
    event.preventDefault();
    const unselected = row.file === undefined && marked.length === 0;
    if (event.repeat || (chosen.id === "discard" && unselected)) return;
    if (!revealTarget()) runAction(chosen);
  };
  const everything: ChangeSelection = filter
    ? { _tag: "Files", paths: shown }
    : { _tag: "All" };
  const discardAll: Action = {
    id: "discard-all",
    label: filter ? "Discard shown" : "Discard all",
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
    label: `${actionLabel} ${filter ? "shown" : "all"}`,
    enabled:
      !disabled &&
      shown.length > 0 &&
      (action === "unstage" || !largeFiles.blocked(shown)),
    run: () => void act(action, section, everything, [headerId(section)]),
  };
  const bothSides =
    changes !== undefined &&
    changes.unstaged.length > 0 &&
    changes.staged.length > 0;
  const sectionStash =
    changes?.head == null
      ? []
      : [
          filter
            ? stash.action("Stash shown…", stashable(shown))
            : bothSides
              ? stash.action(`Stash ${section}…`, stashable(shown))
              : stash.everything,
        ];
  const stashActions =
    sectionStash.length > 0 && bothSides && !filter
      ? [stash.everything, ...sectionStash]
      : sectionStash;
  const showPanel = useShowPanel();
  const inChanges = (command: Listed): Listed => ({
    ...command,
    takesFocus: command.group === "operation",
    run: () => {
      showPanel({ type: "open", kind: "changes" });
      command.run();
    },
  });
  const target = changes?.revision;
  const several = checked.size > 1 && selected.length > 0;
  const chosenFiles = `${selected.length.toLocaleString()} selected ${markedElsewhere ? `${section} ` : ""}${selected.length === 1 ? "file" : "files"}`;
  const chosenTarget = `${target} ${section} ${selected.join("\n")}`;
  const amount = shown.length.toLocaleString();
  const whole = several ? `all ${amount}` : amount;
  const noun = shown.length === 1 ? "file" : "files";
  const filtered = `${amount} shown ${section} ${noun}`;
  const targeted = files.length > 0 && shown.length > 0;
  useCommands("stage", () =>
    several
      ? [
          inChanges({
            ...allAction,
            id: `${action}-selected`,
            label: `${actionLabel} ${chosenFiles}`,
            enabled:
              !disabled &&
              (action === "unstage" || !largeFiles.blocked(selected)),
            target: chosenTarget,
            run: () => void actOn(action, selected),
          }),
        ]
      : [],
  );
  useCommands("stage", () =>
    !targeted ||
    (view.stageFirst !== undefined &&
      !several &&
      rowSelection.folder === undefined)
      ? []
      : [
          inChanges({
            ...allAction,
            label: filter
              ? `${actionLabel} ${amount} shown ${noun}`
              : `${actionLabel} ${whole} ${noun}`,
            target,
          }),
        ],
  );
  useCommands(
    "stage",
    () =>
      !targeted || section !== "unstaged"
        ? []
        : [
            ...(several
              ? [
                  inChanges({
                    ...discardAll,
                    id: "discard-selected",
                    label: `Discard ${chosenFiles}`,
                    enabled: !discardDisabled && !largeFiles.blocked(selected),
                    danger: true,
                    target: chosenTarget,
                    run: () => void actOn("discard", selected),
                  }),
                ]
              : []),
            inChanges({
              ...discardAll,
              label: filter
                ? `Discard ${filtered}`
                : `Discard ${whole} unstaged ${noun}`,
              danger: true,
              ...(several ? { typedWords: 2 } : {}),
              target,
            }),
          ],
    { last: true },
  );
  useCommands("stash", () =>
    targeted
      ? [
          ...(several && changes?.head != null
            ? [
                inChanges({
                  ...stash.action(`Stash ${chosenFiles}…`, stashable(selected)),
                  id: `stash-selected-${section}`,
                  also: "save shelve",
                  target: chosenTarget,
                }),
              ]
            : []),
          ...stashActions.map((action) =>
            inChanges({
              ...action,
              ...(filter
                ? { id: `stash-${section}`, label: `Stash ${filtered}…` }
                : {}),
              also: "save shelve",
              target,
            }),
          ),
        ]
      : [],
  );
  return (
    <FileListSection
      name={`${label} files`}
      title={label}
      headerId={headerId(section)}
      files={files}
      tree={preferences.tree}
      filter={filter}
      targets={rowPaths}
      menu={menu}
      onMenuOpen={rowSelection.menuOpened}
      onMove={rowSelection.move}
      onSelectAll={rowSelection.checkAll}
      onRowKey={handleRowKey}
      chosen={pressed}
      current={rowSelection.current}
      folder={rowSelection.folder}
      selectsFolders
      read={
        rowSelection.folder !== undefined && read?.section === section
          ? read.path
          : undefined
      }
      wanted={currentFileWanted}
      headerMenu={
        view.discardBlocked === undefined
          ? [allAction, ...sectionStash, discardAll]
          : [allAction]
      }
      headerActions={
        newUi && shown.length > 0 ? (
          <Button
            className="ml-auto"
            size="xs"
            variant="ghost"
            disabled={!allAction.enabled}
            onClick={allAction.run}
          >
            {allAction.label}
          </Button>
        ) : null
      }
      notice={(open) => (
        <>
          {open && section === "staged" && changes?.renamesLimited ? (
            <p
              role="status"
              className="shrink-0 px-3 py-1.5 text-meta text-muted-foreground"
            >
              Renames not detected
            </p>
          ) : null}
        </>
      )}
      footer={(open) => (
        <>
          <UnlockConfirmation unlocking={largeFiles.unlocking} />
          {question === undefined ? null : (
            <RestoreQuestion
              path={question.path}
              disabled={disabled}
              onCancel={() => setRestoring(undefined)}
              onConfirm={() => {
                setRestoring(undefined);
                void view.conflicts.restore(question);
              }}
            />
          )}
          {open && several && dock !== null
            ? createPortal(
                <div className="flex flex-wrap items-center justify-end gap-1 border-border border-t px-2 py-1.5">
                  {view.discardBlocked === undefined ? (
                    <DiscardButton
                      size="xs"
                      disabled={disabled || largeFiles.blocked(selected)}
                      onDiscard={() => actOn("discard", selected)}
                    >
                      Discard
                    </DiscardButton>
                  ) : null}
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
                </div>,
                dock,
              )
            : null}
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
            pressed={pressed(row)}
            aside={marked.length > 0 && !pressed(row)}
            several={several}
            current={rowSelection.current(row)}
            disabled={disabled || (action === "stage" && blocked)}
            discardDisabled={discardDisabled || blocked}
            discardHidden={view.discardBlocked !== undefined}
            restore={row.file ? restoreOf(row.key) : undefined}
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
              rowSelection.click(
                row,
                event,
                context.rows,
                context.index,
                context.focus,
              );
              if (plain) onOpen();
            }}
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

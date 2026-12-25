import { IconLayoutSidebarFilled } from "@tabler/icons-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { CommitFile } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { diffReveals } from "#web/features/file-diff/diff-reveal.ts";
import {
  FileListSection,
  type FileRowContext,
  RowLead,
} from "#web/features/file-diff/file-list-section.tsx";
import {
  clearFilterOnEscape,
  FileListToolbar,
} from "#web/features/file-diff/file-list-toolbar.tsx";
import {
  FileRowName,
  LineCounts,
} from "#web/features/file-diff/file-row-name.tsx";
import {
  type ChangeTreeRow,
  fileFilter,
  nearestFile,
  shownPaths,
} from "#web/features/file-diff/file-tree.ts";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import type { FileBeside } from "#web/features/file-diff/hunk-stepper.tsx";
import { ListSplit } from "#web/features/file-diff/list-split.tsx";

export interface ShownFiles {
  readonly treeToggle: ReactNode;
  readonly fileBeside: FileBeside;
  readonly shown: readonly string[];
  readonly open: (path: string) => void;
}

export function CommitFiles({
  files,
  total = files.length,
  opening,
  showAll,
  path,
  select,
  preferences,
  choosePreferences,
  actionsFor,
  onMenuClose,
  lead,
  header,
  children,
}: {
  readonly header?: ReactNode;
  readonly lead?: ReactNode;
  readonly files: readonly CommitFile[];
  readonly total?: number;
  readonly opening?: string;
  readonly showAll?: (() => void) | undefined;
  readonly path: string | null;
  readonly select: (path: string) => void;
  readonly preferences: DiffPreferences;
  readonly choosePreferences: (preferences: DiffPreferences) => void;
  readonly actionsFor?:
    | ((paths: readonly string[], anchor: string) => readonly Action[])
    | undefined;
  readonly onMenuClose?: (() => void) | undefined;
  readonly children: (shown: ShownFiles) => ReactNode;
}) {
  const [typed, setTyped] = useState({ opening, filter: "" });
  const filter = typed.opening === opening ? typed.filter : "";
  const [marked, setMarked] = useState<{
    readonly files: readonly CommitFile[];
    readonly paths: ReadonlySet<string>;
  }>({ files, paths: new Set() });
  const checked = marked.files === files ? marked.paths : new Set<string>();
  const setChecked = (paths: ReadonlySet<string>) =>
    setMarked({ files, paths });
  const [scope, setScope] = useState<{
    readonly files: readonly CommitFile[];
    readonly folder: string;
  }>();
  const anchor = useRef<string | null>(null);
  const unfiltered = useRef<{ readonly opening: unknown; path: string }>(null);
  const list = useRef<HTMLDivElement>(null);
  const selected: ReadonlySet<string> =
    path !== null && (checked.size > 1 || checked.has(path))
      ? checked
      : new Set(path === null ? [] : [path]);
  const tree = preferences.commitTree && files.length > 1;
  const sole = files.length === 1 && showAll !== undefined;
  const alone = sole || (lead == null && files.length === 1);
  const frame = useRef<HTMLDivElement>(null);
  const tight = useNarrowerThan(frame, 40);
  const narrow = tight || alone;
  const [treeChoice, setTreeChoice] = useState<{
    readonly shown: boolean;
    readonly path: string | null;
  }>();
  const treeShown =
    treeChoice === undefined || alone || (narrow && treeChoice.path !== path)
      ? !narrow
      : treeChoice.shown;
  const toggleSlot = useRef<HTMLSpanElement>(null);
  const refocus = useRef(false);
  const focusToggle = useCallback(() => {
    const button = toggleSlot.current?.querySelector("button");
    if (!refocus.current || button == null) return;
    refocus.current = false;
    button.focus();
  }, []);
  useLayoutEffect(focusToggle);
  const attachToggle = useCallback(
    (slot: HTMLSpanElement) => {
      toggleSlot.current = slot;
      focusToggle();
      return () => {
        refocus.current ||= slot.contains(document.activeElement);
        toggleSlot.current = null;
      };
    },
    [focusToggle],
  );
  const chooseTree = (shown: boolean | undefined) => {
    refocus.current = true;
    setTreeChoice(
      shown === undefined || (narrow && !shown) ? undefined : { shown, path },
    );
  };
  const widen = () => {
    flushSync(() => {
      showAll?.();
      setTreeChoice({ shown: true, path });
    });
    frame.current
      ?.querySelector<HTMLElement>('[data-file-row][tabindex="0"]')
      ?.focus();
  };
  const selectInTree = (next: string) => {
    unfiltered.current = null;
    select(next);
    if (treeChoice !== undefined) setTreeChoice({ ...treeChoice, path: next });
  };
  const applyFilter = (next: string) => {
    setTyped({ opening, filter: next });
    const before = unfiltered.current;
    const wanted =
      before !== null && before.opening === opening ? before.path : path;
    const shown = shownPaths(files, next);
    const target =
      wanted !== null && shown.includes(wanted) ? wanted : shown[0];
    if (target === undefined) return;
    if (target !== path) selectInTree(target);
    unfiltered.current =
      target === wanted || wanted === null ? null : { opening, path: wanted };
  };
  const matching = useMemo(() => shownPaths(files, filter), [files, filter]);
  const folder =
    tree && scope?.files === files && path?.startsWith(scope.folder)
      ? scope.folder
      : undefined;
  const shown = useMemo(
    () =>
      folder === undefined
        ? matching
        : matching.filter((path) => path.startsWith(folder)),
    [matching, folder],
  );
  const listed = shown.length;
  const narrowed = treeShown || listed === total ? "" : `${listed}/${total}`;
  const treeToggle =
    alone && !sole ? null : (
      <span ref={attachToggle} className="contents">
        <Button
          aria-label={
            sole
              ? `Show all ${total.toLocaleString()} files`
              : `Files pane${narrowed && `, ${listed} of ${total}`}`
          }
          aria-pressed={sole ? undefined : treeShown}
          className="text-muted-foreground aria-pressed:bg-sidebar-accent aria-pressed:text-foreground"
          onClick={sole ? widen : () => chooseTree(!treeShown)}
          size={narrowed || !treeShown ? "xs" : "icon-xs"}
          variant="ghost"
        >
          <IconLayoutSidebarFilled aria-hidden="true" />
          {narrowed ? (
            <span>
              {sole ? "Show all" : narrowed}
              <span className="hidden @min-[36rem]:inline">
                {sole ? ` ${total.toLocaleString()} files` : " files"}
              </span>
            </span>
          ) : treeShown ? null : (
            <span className="hidden @min-[30rem]:inline">
              {total.toLocaleString()} files
            </span>
          )}
        </Button>
      </span>
    );

  const extend = (
    event: Pick<MouseEvent, "shiftKey">,
    row: ChangeTreeRow<CommitFile>,
    rows: readonly ChangeTreeRow<CommitFile>[],
    index: number,
    focus?: (key: string) => void,
  ) => {
    const start = rows.findIndex(
      (entry) => entry.key === (anchor.current ?? path),
    );
    const paths =
      event.shiftKey && start >= 0
        ? rows
            .slice(Math.min(start, index), Math.max(start, index) + 1)
            .flatMap((entry) =>
              entry.file || entry === row ? entry.paths : [],
            )
        : row.paths;
    const next = new Set(
      event.shiftKey || folder !== undefined ? [] : selected,
    );
    setScope(undefined);
    const remove = !event.shiftKey && paths.every((entry) => next.has(entry));
    for (const entry of paths) {
      if (remove) next.delete(entry);
      else next.add(entry);
    }
    const nearest = remove
      ? (nearestFile(rows, index, (entry) => next.has(entry)) ??
        rows.flatMap((entry) => entry.paths).find((entry) => next.has(entry)))
      : undefined;
    if (!event.shiftKey) anchor.current = nearest ?? row.key;
    setChecked(next);
    const [first] = remove ? [nearest] : next;
    if (path !== null && !next.has(path) && first !== undefined)
      selectInTree(first);
    if (rows.some((entry) => entry.key === nearest)) focus?.(nearest ?? "");
  };

  const openFolder = (row: ChangeTreeRow<CommitFile>) => {
    const inside = path !== null && row.paths.includes(path);
    const target = inside ? path : row.paths[0];
    if (target === undefined) return;
    anchor.current = row.key;
    setChecked(new Set());
    setScope({ files, folder: row.key });
    if (inside) diffReveals.emit(path);
    else selectInTree(target);
  };

  const click = (
    event: MouseEvent<HTMLButtonElement>,
    row: ChangeTreeRow<CommitFile>,
    rows: readonly ChangeTreeRow<CommitFile>[],
    index: number,
    { toggle, focus }: Pick<FileRowContext<CommitFile>, "toggle" | "focus">,
  ) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey)
      return extend(event, row, rows, index, focus);
    anchor.current = row.key;
    if (row.file === undefined) {
      if (event.detail === 2) return toggle(row.key);
      openFolder(row);
      if (narrow) chooseTree(undefined);
      return;
    }
    setScope(undefined);
    setChecked(new Set([row.file.path]));
    unfiltered.current = null;
    diffReveals.emit(row.file.path);
    select(row.file.path);
    if (narrow) chooseTree(undefined);
  };

  const move = (
    row: ChangeTreeRow<CommitFile>,
    event: KeyboardEvent,
    rows: readonly ChangeTreeRow<CommitFile>[],
    index: number,
  ) => {
    if (row.file === undefined) {
      if (!event.shiftKey) openFolder(row);
      return;
    }
    if (event.shiftKey) return extend(event, row, rows, index);
    setScope(undefined);
    anchor.current = row.key;
    setChecked(new Set(row.paths));
    selectInTree(row.key);
  };

  const marks = (row: ChangeTreeRow<CommitFile>) =>
    folder === undefined
      ? row.file !== undefined && selected.has(row.key)
      : row.key === folder;
  const menuPaths = (row: ChangeTreeRow<CommitFile>) =>
    row.file !== undefined && marks(row)
      ? [...selected].filter(fileFilter(filter))
      : row.paths;

  const pick = (row: ChangeTreeRow<CommitFile>) => {
    const target = menuTarget(row);
    if (target === undefined || actionsFor === undefined) return;
    if (row.file === undefined) return openFolder(row);
    setScope(undefined);
    if (!marks(row)) {
      anchor.current = row.key;
      setChecked(new Set(row.paths));
    }
    selectInTree(target);
  };

  const fileList = (
    <section
      aria-label="Files"
      className="flex h-full min-h-0 flex-col bg-background pb-1"
      ref={list}
      onKeyDown={clearFilterOnEscape(filter, applyFilter)}
    >
      {files.length === 1 && lead != null ? (
        <div className="flex h-10 shrink-0 items-center gap-1 px-2">
          {lead}
          {treeToggle}
        </div>
      ) : files.length === 1 && !narrow ? null : (
        <FileListToolbar
          count={files.length}
          filter={filter}
          onFilter={applyFilter}
          tree={tree}
          onTree={(commitTree) =>
            choosePreferences({ ...preferences, commitTree })
          }
          region={list}
        >
          {treeToggle}
        </FileListToolbar>
      )}
      {lead == null || files.length === 1 ? null : (
        <div className="flex shrink-0 px-2 pt-1 pb-1.5">{lead}</div>
      )}
      <FileListSection
        name="Changed files"
        title="Changed files"
        untitled
        files={files}
        tree={tree}
        filter={filter}
        chosen={marks}
        current={(row) =>
          folder === undefined
            ? row.file !== undefined && row.key === path
            : row.key === folder
        }
        folder={folder}
        selectsFolders
        read={folder === undefined ? undefined : (path ?? undefined)}
        menu={
          actionsFor &&
          ((row) => {
            const target = menuTarget(row);
            return target === undefined
              ? []
              : actionsFor(menuPaths(row), target);
          })
        }
        onMenuClose={onMenuClose}
        onMenuOpen={pick}
        targets={menuPaths}
        onMove={move}
        onSelectAll={(paths, open) => {
          anchor.current = open;
          setScope(undefined);
          setChecked(new Set(paths));
          if (open !== path) selectInTree(open);
        }}
      >
        {(row, { rows, index, collapsed, toggle, focus, tabIndex }) => {
          const file = row.file;
          const statusId = `commit-status-${encodeURIComponent(row.key)}`;
          const counts =
            file && !(files.length === 1 && !narrow) ? (
              <LineCounts
                lines={file.lines}
                className="ml-auto min-w-0 shrink-0"
              />
            ) : null;
          return (
            <button
              type="button"
              data-file-row={row.key}
              tabIndex={tabIndex}
              className="flex h-full min-w-0 flex-1 cursor-default items-center gap-2 text-left outline-none after:absolute after:inset-0"
              aria-label={
                file
                  ? `${file.path}${file.previousPath ? ` renamed from ${file.previousPath}` : ""}`
                  : `Folder ${row.key}`
              }
              aria-pressed={marks(row)}
              aria-expanded={file ? undefined : !collapsed.has(row.key)}
              aria-describedby={file ? statusId : undefined}
              onClick={(event) =>
                click(event, row, rows, index, { toggle, focus })
              }
            >
              <RowLead
                row={row}
                collapsed={collapsed}
                onToggle={!file ? () => toggle(row.key) : undefined}
              />
              <FileRowName
                row={row}
                tree={tree}
                statusId={statusId}
                counts={counts}
              />
              {tree ? counts : null}
            </button>
          );
        }}
      </FileListSection>
    </section>
  );
  const fileBeside: FileBeside = (step) => {
    const next = path === null ? undefined : shown[shown.indexOf(path) + step];
    return next === undefined
      ? undefined
      : { path: next, open: () => selectInTree(next) };
  };
  const diff = children({
    treeToggle: treeShown ? null : treeToggle,
    fileBeside,
    shown,
    open: selectInTree,
  });

  return (
    <div ref={frame} className="flex min-h-0 flex-1 flex-col" data-diff-pane>
      {tight ? header : null}
      {tight === undefined ? null : (
        <ListSplit
          narrow={tight}
          id="commit-files"
          handle="Resize changed-file tree"
          list={treeShown ? fileList : null}
        >
          {header === undefined ? (
            diff
          ) : (
            <div className="flex h-full flex-col">
              {tight ? null : header}
              <div className="min-h-0 flex-1">{diff}</div>
            </div>
          )}
        </ListSplit>
      )}
    </div>
  );
}

function useNarrowerThan(frame: RefObject<HTMLElement | null>, rem: number) {
  const [narrow, setNarrow] = useState<boolean>();
  useLayoutEffect(() => {
    const element = frame.current;
    if (element === null) return;
    const measure = () => {
      const root = Number.parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      );
      setNarrow(element.clientWidth < rem * root);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [frame, rem]);
  return narrow;
}

function menuTarget(row: ChangeTreeRow<CommitFile>) {
  return row.file?.path ?? row.paths[0];
}

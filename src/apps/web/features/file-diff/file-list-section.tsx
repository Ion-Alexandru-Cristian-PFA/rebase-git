import { type Icon, IconChevronDown } from "@tabler/icons-react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  type ContextMenuActions,
  ContextMenuContent,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { SectionTitle } from "#web/components/ui/section-title.tsx";
import {
  type ChangeTreeRow,
  changeTree,
  changeTreeRows,
  fileFilter,
  shownPaths,
} from "#web/features/file-diff/file-tree.ts";
import { isShortcut } from "#web/features/shortcuts/shortcuts.tsx";
import { listKeyIndex } from "#web/lib/list-key-index.ts";
import {
  type ListenerBus,
  listenerBus,
  useListener,
} from "#web/lib/listener-bus.ts";
import { isHiddenOption, revealHiddenOption } from "#web/lib/reveal-option.ts";
import { cn } from "#web/lib/utils.ts";

export interface FileRowContext<File extends { readonly path: string }> {
  readonly rows: readonly ChangeTreeRow<File>[];
  readonly index: number;
  readonly collapsed: ReadonlySet<string>;
  readonly toggle: (key: string) => void;
  readonly focus: (key: string) => void;
  readonly tabIndex: 0 | -1;
}

export interface SectionLook {
  readonly Icon: Icon;
  readonly className: string;
}

const unwanted = listenerBus<void>();

export function FileListSection<File extends { readonly path: string }>({
  name,
  title,
  look,
  files,
  tree,
  filter,
  headerId,
  untitled = false,
  headerMenu,
  headerActions,
  notice,
  footer,
  chosen,
  current,
  folder,
  selectsFolders = false,
  read,
  wanted,
  menu,
  onMenuClose,
  onMenuOpen,
  targets = ownPaths,
  onMove,
  onSelectAll,
  onRowKey,
  children,
}: {
  readonly name: string;
  readonly title: string;
  readonly look?: SectionLook;
  readonly files: readonly File[];
  readonly tree: boolean;
  readonly filter: string;
  readonly headerId?: string | undefined;
  readonly untitled?: boolean;
  readonly headerMenu?: readonly Action[];
  readonly headerActions?: ReactNode;
  readonly notice?: (open: boolean) => ReactNode;
  readonly footer?: (open: boolean) => ReactNode;
  readonly chosen: (row: ChangeTreeRow<File>) => boolean;
  readonly current?: ((row: ChangeTreeRow<File>) => boolean) | undefined;
  readonly folder?: string | undefined;
  readonly selectsFolders?: boolean;
  readonly read?: string | undefined;
  readonly wanted?: ListenerBus<void>;
  readonly menu?: ((row: ChangeTreeRow<File>) => readonly Action[]) | undefined;
  readonly onMenuClose?: (() => void) | undefined;
  readonly onMenuOpen?: ((row: ChangeTreeRow<File>) => void) | undefined;
  readonly targets?: (row: ChangeTreeRow<File>) => readonly string[];
  readonly onMove?: (
    row: ChangeTreeRow<File>,
    event: KeyboardEvent<HTMLElement>,
    rows: readonly ChangeTreeRow<File>[],
    index: number,
  ) => void;
  readonly onSelectAll?: (paths: readonly string[], open: string) => void;
  readonly onRowKey?: (
    row: ChangeTreeRow<File>,
    event: KeyboardEvent<HTMLElement>,
    rows: readonly ChangeTreeRow<File>[],
    revealTarget: () => boolean,
  ) => void;
  readonly children: (
    row: ChangeTreeRow<File>,
    context: FileRowContext<File>,
  ) => ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const built = useMemo(
    () => changeTree(files, tree, filter),
    [files, tree, filter],
  );
  const rows = useMemo(
    () => changeTreeRows(built, collapsed),
    [built, collapsed],
  );
  const [menuKey, setMenuKey] = useState<string>();
  const [menuPaths, setMenuPaths] = useState<readonly string[]>([]);
  const [headerPaths, setHeaderPaths] = useState<readonly string[]>();
  const headerMenuActions = useRef<ContextMenuActions>(null);
  const headerMoved =
    headerPaths !== undefined &&
    !samePaths(
      headerPaths,
      files.map(({ path }) => path),
    );
  useEffect(() => {
    if (headerMoved) headerMenuActions.current?.close();
  }, [headerMoved]);
  const menuIndex =
    menuKey === undefined ? -1 : rows.findIndex((row) => row.key === menuKey);
  const menuRow = rows[menuIndex];
  const shown = menuRow === undefined ? undefined : menu?.(menuRow);
  const emptied =
    menuKey !== undefined &&
    ((shown?.length ?? 0) === 0 ||
      (menuRow !== undefined && !samePaths(menuPaths, targets(menuRow))));
  const menuActions = useRef<ContextMenuActions>(null);
  const closeMenu = useEffectEvent(() => {
    setMenuKey(undefined);
    onMenuClose?.();
  });
  const [focusedKey, setFocusedKey] = useState<string>();
  const focusedIndex = rows.findIndex((row) => row.key === focusedKey);
  const activeIndex =
    focusedIndex >= 0
      ? focusedIndex
      : Math.max(rows.findIndex(current ?? chosen), 0);
  const virtualizer = useVirtualizer({
    count: open ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) =>
      tree || rows[index]?.file === undefined ? 28 : 36,
    overscan: 6,
    getItemKey: (index) => rows[index]?.key ?? index,
    rangeExtractor: (range) => {
      const kept = [menuIndex, activeIndex].filter(
        (index) => index >= 0 && index < range.count,
      );
      return [...new Set([...defaultRangeExtractor(range), ...kept])].sort(
        (left, right) => left - right,
      );
    },
  });
  const currentIndex =
    current === undefined || !open ? -1 : rows.findIndex(current);
  const currentKey = rows[currentIndex]?.key;
  const showCurrent = useEffectEvent(() =>
    virtualizer.scrollToIndex(currentIndex),
  );
  const measured = (virtualizer.scrollRect?.height ?? 0) > 0;
  const reveal = currentKey === undefined ? undefined : `${tree} ${currentKey}`;
  const revealed = useRef<string>(undefined);
  useEffect(() => {
    if (reveal === undefined) revealed.current = undefined;
    else if (measured && revealed.current !== reveal) {
      revealed.current = reveal;
      showCurrent();
    }
  }, [measured, reveal]);
  const placed =
    current === undefined ? undefined : built.find(({ row }) => current(row));
  const placedKey = placed?.row.key;
  const uncover = (path: string | undefined) => {
    setOpen(true);
    if ([...collapsed].some((key) => path?.startsWith(key)))
      setCollapsed(
        new Set([...collapsed].filter((key) => !path?.startsWith(key))),
      );
  };
  const uncoverPlaced = useEffectEvent(() => uncover(placedKey));
  useEffect(() => {
    if (placedKey !== undefined) uncoverPlaced();
  }, [placedKey]);
  useListener(wanted ?? unwanted, () => {
    if (placedKey === undefined) return;
    flushSync(() => {
      uncover(placedKey);
      setFocusedKey(placedKey);
    });
    showCurrent();
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-file-row][tabindex="0"]`)
      ?.focus({ preventScroll: true });
  });
  const chosenKey = onlyKey(rows, chosen);
  const several = chosenKey === undefined && rows.some(chosen);
  const followed = useRef(false);
  const focusRow = (key: string) => {
    followed.current = true;
    setFocusedKey(key);
    virtualizer.scrollToIndex(rows.findIndex((row) => row.key === key));
  };
  const followChosen = useEffectEvent(() => {
    if (
      chosenKey === undefined ||
      chosenKey === focusedKey ||
      scrollRef.current?.contains(document.activeElement) !== true
    )
      return;
    focusRow(chosenKey);
  });
  useEffect(() => {
    if (chosenKey !== undefined) followChosen();
  }, [chosenKey]);
  useEffect(() => {
    if (focusedKey === undefined || !followed.current) return;
    followed.current = false;
    const row = scrollRef.current?.querySelector<HTMLElement>(
      `[data-file-row][tabindex="0"]`,
    );
    row?.focus({ preventScroll: true });
    revealHiddenOption(row ?? null);
  }, [focusedKey]);
  const items = virtualizer.getVirtualItems();
  const hidden =
    menuKey !== undefined && !items.some((item) => item.index === menuIndex);
  useEffect(() => {
    if (hidden) closeMenu();
    else if (emptied) menuActions.current?.close();
  }, [emptied, hidden]);
  const totalSize = virtualizer.getTotalSize();
  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const focusAt = (index: number) => {
    const row = rows[index];
    if (row === undefined || index === activeIndex) return undefined;
    flushSync(() => setFocusedKey(row.key));
    virtualizer.scrollToIndex(index);
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-file-row][tabindex="0"]`)
      ?.focus({ preventScroll: true });
    return row;
  };
  const chosenInSight = () => {
    const inSight = new Set(
      [
        ...(scrollRef.current?.querySelectorAll<HTMLElement>(
          "[data-file-row]",
        ) ?? []),
      ]
        .filter((element) => !isHiddenOption(element))
        .map(({ dataset }) => dataset.fileRow),
    );
    const seen = rows.filter((row) => chosen(row) && inSight.has(row.key));
    return seen.find(({ key }) => key === currentKey) ?? seen[0];
  };
  const revealTarget = () => {
    const target =
      placed !== undefined && chosen(placed.row)
        ? placed.row
        : (rows.find(chosen) ?? built.find(({ row }) => chosen(row))?.row);
    if (target === undefined) return revealHiddenOption(document.activeElement);
    if (chosenInSight() !== undefined) return false;
    uncover(target.key);
    focusRow(target.key);
    return true;
  };
  const openMenuWithKeys = (row: ChangeTreeRow<File>) => {
    const own = chosen(row) || (row.file === undefined && !selectsFolders);
    if (own ? revealHiddenOption(document.activeElement) : revealTarget())
      return;
    const target = own ? undefined : chosenInSight();
    if (target !== undefined) focusAt(rows.indexOf(target));
    openContextMenuAt(document.activeElement);
  };
  const moveTo = (index: number, event: KeyboardEvent<HTMLElement>) => {
    const row = focusAt(index);
    if (row !== undefined) onMove?.(row, event, rows, index);
  };
  const selectWithKeys = (
    row: ChangeTreeRow<File>,
    event: KeyboardEvent<HTMLElement>,
  ) => {
    if (onSelectAll === undefined) return false;
    if (isShortcut("selectAll", event)) {
      const shown = placed?.row.file === undefined ? undefined : placed.row.key;
      const open = shown ?? row.file?.path ?? row.paths[0];
      if (open === undefined) return false;
      onSelectAll(shownPaths(files, filter), open);
      if (row.file === undefined) {
        uncover(open);
        focusRow(open);
      }
    } else if (isShortcut("focusDown", event)) focusAt(activeIndex + 1);
    else if (isShortcut("focusUp", event)) focusAt(activeIndex - 1);
    else if (
      (row.file !== undefined || selectsFolders) &&
      isShortcut("toggleSelected", event)
    ) {
      if (!event.repeat)
        event.target.dispatchEvent(
          new MouseEvent("click", { bubbles: true, ctrlKey: true }),
        );
    } else return false;
    event.preventDefault();
    return true;
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const row = rows[activeIndex];
    if (
      row === undefined ||
      event.altKey ||
      !(event.target instanceof HTMLElement) ||
      !event.target.matches("[data-file-row]")
    )
      return;
    if (menu !== undefined && isContextMenuKey(event)) {
      event.preventDefault();
      openMenuWithKeys(row);
    }
    if (event.defaultPrevented || selectWithKeys(row, event)) return;
    const plain = !event.ctrlKey && !event.metaKey;
    const key = plain ? event.key : "";
    const listed = listKeyIndex(
      { key, altKey: false },
      activeIndex,
      rows.length,
    );
    const target = event.shiftKey
      ? listed === undefined
        ? undefined
        : fileToward(rows, activeIndex, listed)
      : (listed ?? treeKeyTarget(key, rows, activeIndex, collapsed));
    if (target === undefined) return onRowKey?.(row, event, rows, revealTarget);
    event.preventDefault();
    if (target === "toggle") toggle(row.key);
    else moveTo(target, event);
  };
  const matching = useMemo(
    () => files.filter(({ path }) => fileFilter(filter)(path)).length,
    [files, filter],
  );
  const heading = (
    <SectionTitle
      title={title}
      count={
        files.length > 0 && (!open || matching < files.length)
          ? countOf(matching, files.length)
          : undefined
      }
      empty={files.length === 0}
    />
  );
  const roomy = headerActions === undefined;
  const icon =
    look === undefined ? null : (
      <look.Icon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0",
          !roomy && "@max-[17rem]:hidden",
          files.length > 0 && look.className,
          !roomy &&
            files.length > 0 &&
            open &&
            "@max-[19rem]:group-hover/section:hidden @max-[19rem]:group-focus-visible/section:hidden",
        )}
      />
    );
  const header =
    files.length === 0 ? (
      <div
        id={headerId}
        tabIndex={-1}
        className="flex h-8 min-w-max flex-auto items-center gap-2 px-1 text-body text-muted-foreground outline-none select-none"
      >
        {icon}
        {heading}
      </div>
    ) : (
      <button
        type="button"
        id={headerId}
        aria-label={`${open ? "Collapse" : "Expand"} ${title.toLowerCase()}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={
          headerMenu === undefined
            ? undefined
            : (event) => {
                if (isContextMenuKey(event))
                  openMenu(event, event.currentTarget);
              }
        }
        className="group/section relative flex h-8 min-w-max flex-auto cursor-default items-center gap-2 rounded-control px-1 text-left text-body text-muted-foreground outline-none select-none hover:bg-sidebar-accent/50 focus-visible:ring-1 focus-visible:ring-sidebar-ring"
      >
        {icon}
        {icon !== null && open && !roomy ? (
          <IconChevronDown
            aria-hidden="true"
            className="hidden size-3.5 shrink-0 @min-[17rem]:@max-[19rem]:group-hover/section:block @min-[17rem]:@max-[19rem]:group-focus-visible/section:block"
          />
        ) : null}
        {heading}
        <IconChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
            open && icon === null
              ? "@max-[19rem]:-mr-5.5 [@media(hover:hover)]:not-group-hover/section:not-group-focus-visible/section:opacity-0"
              : open && roomy
                ? "[@media(hover:hover)]:not-group-hover/section:not-group-focus-visible/section:opacity-0"
                : open
                  ? "@max-[17rem]:-mr-5.5 @min-[17rem]:@max-[19rem]:hidden [@media(hover:hover)]:not-group-hover/section:not-group-focus-visible/section:opacity-0"
                  : "-rotate-90",
          )}
        />
      </button>
    );
  return (
    <section
      aria-label={name}
      onFocus={({ target }) => {
        const key = target.dataset.fileRow;
        if (key !== undefined) setFocusedKey(key);
      }}
      onKeyDown={handleKeyDown}
      data-filled={files.length > 0 ? "" : undefined}
      className="flex max-h-max min-h-8 flex-1 flex-col [[data-filled]+&[data-filled]]:mt-1.5"
    >
      {untitled ? null : (
        <div className="@container shrink-0">
          <div className="mx-2 flex flex-wrap items-center gap-0.5">
            {headerMenu === undefined || files.length === 0 ? (
              header
            ) : (
              <ContextMenu
                actionsRef={headerMenuActions}
                onOpenChange={(open) =>
                  setHeaderPaths(
                    open ? files.map(({ path }) => path) : undefined,
                  )
                }
              >
                <ContextMenuTrigger render={header} />
                <ContextMenuContent className="w-max min-w-40">
                  <ActionMenuItems actions={headerMenu} />
                </ContextMenuContent>
              </ContextMenu>
            )}
            {headerActions}
          </div>
        </div>
      )}
      {notice?.(open)}
      <div
        ref={scrollRef}
        className="group/files min-h-0 overflow-auto pl-2 [scrollbar-gutter:stable]"
      >
        <div style={{ height: totalSize, position: "relative" }}>
          {items.map((item) => {
            const row = rows[item.index];
            if (!row) return null;
            const inside = (key: string | undefined) =>
              folder !== undefined &&
              key !== undefined &&
              key !== folder &&
              key.startsWith(folder);
            const below = inside(rows[item.index + 1]?.key);
            const element = (
              <div
                key={row.key}
                data-current={current?.(row) || undefined}
                className={cn(
                  several &&
                    "[--row-hover:color-mix(in_srgb,var(--foreground)_3.5%,transparent)] dark:[--row-hover:color-mix(in_srgb,var(--foreground)_7%,transparent)]",
                  "group absolute inset-x-0 flex items-center gap-2 rounded-control pr-1 text-body select-none has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-sidebar-ring has-[:focus-visible]:ring-inset",
                  chosen(row)
                    ? cn(
                        "text-sidebar-accent-foreground",
                        current?.(row) === false
                          ? "bg-(--selected)"
                          : several
                            ? "bg-(--selected-focused) [--destructive:var(--popover-selected-destructive)] [--muted-foreground:var(--popover-selected-muted)]"
                            : "bg-(--selected) [--muted-foreground:var(--popover-selected-muted)] group-focus-within/files:bg-(--selected-focused) group-focus-within/files:[--destructive:var(--popover-selected-destructive)]",
                      )
                    : "text-sidebar-foreground has-[[data-file-row]:focus-visible]:bg-(--row-hover) hover:bg-(--row-hover) hover:text-sidebar-accent-foreground",
                  row.key === read &&
                    "font-semibold text-sidebar-accent-foreground",
                  (several || !chosen(row)) &&
                    current?.(row) &&
                    "font-semibold",
                  inside(row.key) && "rounded-none",
                  inside(row.key) && !chosen(row) && "bg-sidebar-accent/35",
                  row.key === folder && below && "rounded-b-none",
                  inside(row.key) && !below && "rounded-b-control",
                )}
                style={{
                  height: item.size,
                  transform: `translateY(${item.start}px)`,
                  paddingLeft:
                    (row.file === undefined ? 2 : row.depth > 0 ? 24 : 8) +
                    row.depth * 12,
                }}
              >
                {children(row, {
                  rows,
                  index: item.index,
                  collapsed,
                  toggle,
                  focus: focusRow,
                  tabIndex: item.index === activeIndex ? 0 : -1,
                })}
              </div>
            );
            return menu === undefined ? (
              element
            ) : (
              <ContextMenu
                key={row.key}
                actionsRef={menuKey === row.key ? menuActions : undefined}
                onOpenChange={(open, details) => {
                  if (!open) closeMenu();
                  else if (menu(row).length === 0) details.cancel();
                  else {
                    setMenuKey(row.key);
                    setMenuPaths(targets(row));
                    onMenuOpen?.(row);
                  }
                }}
              >
                <ContextMenuTrigger render={element} />
                <ContextMenuContent className="w-max min-w-48 max-w-md">
                  <ActionMenuItems
                    actions={
                      row === menuRow && shown !== undefined
                        ? shown
                        : () => menu(row)
                    }
                  />
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </div>
        {untitled && files.length > 0 && rows.length === 0 ? (
          <p className="p-3 text-meta text-muted-foreground">
            No matching files
          </p>
        ) : null}
      </div>
      {footer?.(open)}
    </section>
  );
}

function treeKeyTarget<File extends { readonly path: string }>(
  key: string,
  rows: readonly ChangeTreeRow<File>[],
  index: number,
  collapsed: ReadonlySet<string>,
) {
  const row = rows[index];
  if (row === undefined || (key !== "ArrowLeft" && key !== "ArrowRight"))
    return undefined;
  const folder = row.file === undefined;
  const closed = collapsed.has(row.key);
  if (key === "ArrowRight")
    return folder ? (closed ? "toggle" : index + 1) : undefined;
  if (folder && !closed) return "toggle";
  const parent = rows
    .slice(0, index)
    .findLastIndex((entry) => entry.depth < row.depth);
  return parent < 0 ? undefined : parent;
}

function openMenu(event: KeyboardEvent<HTMLElement>, target: Element | null) {
  event.preventDefault();
  if (!revealHiddenOption(target)) openContextMenuAt(target);
}

function ownPaths({ paths }: { readonly paths: readonly string[] }) {
  return paths;
}

export function RowLead<File extends { readonly path: string }>({
  row,
  collapsed,
  onToggle,
}: {
  readonly row: ChangeTreeRow<File>;
  readonly collapsed: ReadonlySet<string>;
  readonly onToggle?: (() => void) | undefined;
}) {
  if (row.file !== undefined) return null;
  const closed = collapsed.has(row.key);
  return (
    <span
      aria-hidden="true"
      className="z-1 -mr-2 -ml-1.5 flex shrink-0 self-stretch items-center pr-2 pl-1.5"
      onClick={
        onToggle === undefined
          ? undefined
          : (event) => {
              event.stopPropagation();
              onToggle();
            }
      }
    >
      <IconChevronDown
        className={`size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none ${closed ? "-rotate-90" : ""}`}
      />
    </span>
  );
}

function fileToward<File extends { readonly path: string }>(
  rows: readonly ChangeTreeRow<File>[],
  from: number,
  to: number,
) {
  const step = to < from ? -1 : 1;
  const isFile = (index: number) => rows[index]?.file !== undefined;
  for (let index = to; rows[index] !== undefined; index += step)
    if (isFile(index)) return index;
  for (let index = to; index !== from; index -= step)
    if (isFile(index)) return index;
  return from;
}

function onlyKey<File extends { readonly path: string }>(
  rows: readonly ChangeTreeRow<File>[],
  chosen: (row: ChangeTreeRow<File>) => boolean,
) {
  let only: string | undefined;
  for (const row of rows) {
    if (row.file === undefined || !chosen(row)) continue;
    if (only !== undefined) return undefined;
    only = row.key;
  }
  return only;
}

function countOf(matching: number, all: number) {
  return matching === all
    ? all.toLocaleString()
    : `${matching.toLocaleString()} of ${all.toLocaleString()}`;
}

function samePaths(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((path, index) => path === right[index])
  );
}

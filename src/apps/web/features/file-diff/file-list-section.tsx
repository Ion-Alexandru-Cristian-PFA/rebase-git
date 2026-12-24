import {
  type Icon,
  IconChevronDown,
  IconFolder,
  IconFolderOpen,
} from "@tabler/icons-react";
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
import { FileIcon } from "#web/components/ui/file-icon.tsx";
import {
  type ChangeTreeRow,
  changeTree,
  changeTreeRows,
} from "#web/features/file-diff/file-tree.ts";
import { listKeyIndex } from "#web/lib/list-key-index.ts";
import { cn } from "#web/lib/utils.ts";

export interface FileRowContext<File extends { readonly path: string }> {
  readonly rows: readonly ChangeTreeRow<File>[];
  readonly index: number;
  readonly collapsed: ReadonlySet<string>;
  readonly toggle: (key: string) => void;
  readonly tabIndex: 0 | -1;
}

export interface SectionLook {
  readonly Icon: Icon;
  readonly className: string;
}

export function FileListSection<File extends { readonly path: string }>({
  name,
  title,
  look,
  files,
  tree,
  filter,
  grow,
  headerId,
  headerMenu,
  headerActions,
  notice,
  footer,
  chosen,
  current,
  folder,
  menu,
  onMenuClose,
  onMenuOpen,
  onMove,
  onRowKey,
  children,
}: {
  readonly name: string;
  readonly title: string;
  readonly look: SectionLook;
  readonly files: readonly File[];
  readonly tree: boolean;
  readonly filter: string;
  readonly grow: boolean;
  readonly headerId?: string | undefined;
  readonly headerMenu?: readonly Action[];
  readonly headerActions?: ReactNode;
  readonly notice?: (open: boolean) => ReactNode;
  readonly footer?: (open: boolean) => ReactNode;
  readonly chosen: (row: ChangeTreeRow<File>) => boolean;
  readonly current?: ((row: ChangeTreeRow<File>) => boolean) | undefined;
  readonly folder?: string | undefined;
  readonly menu?: ((row: ChangeTreeRow<File>) => readonly Action[]) | undefined;
  readonly onMenuClose?: (() => void) | undefined;
  readonly onMenuOpen?: ((row: ChangeTreeRow<File>) => void) | undefined;
  readonly onMove?: (
    row: ChangeTreeRow<File>,
    event: KeyboardEvent<HTMLElement>,
    rows: readonly ChangeTreeRow<File>[],
    index: number,
  ) => void;
  readonly onRowKey?: (
    row: ChangeTreeRow<File>,
    event: KeyboardEvent<HTMLElement>,
    rows: readonly ChangeTreeRow<File>[],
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
  const menuIndex =
    menuKey === undefined ? -1 : rows.findIndex((row) => row.key === menuKey);
  const menuRow = rows[menuIndex];
  const shown = menuRow === undefined ? undefined : menu?.(menuRow);
  const emptied = menuKey !== undefined && (shown?.length ?? 0) === 0;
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
      tree || rows[index]?.file === undefined ? 32 : 44,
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
  const moveTo = (index: number, event: KeyboardEvent<HTMLElement>) => {
    const row = rows[index];
    if (row === undefined || index === activeIndex) return;
    flushSync(() => setFocusedKey(row.key));
    virtualizer.scrollToIndex(index);
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-file-row][tabindex="0"]`)
      ?.focus({ preventScroll: true });
    onMove?.(row, event, rows, index);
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
    if (menu !== undefined) openMenu(event);
    if (event.defaultPrevented) return;
    const plain = !event.ctrlKey && !event.metaKey;
    const key = plain ? event.key : "";
    const target =
      listKeyIndex(key, activeIndex, rows.length) ??
      treeKeyTarget(key, rows, activeIndex, collapsed);
    if (target === undefined) return onRowKey?.(row, event, rows);
    event.preventDefault();
    if (target === "toggle") toggle(row.key);
    else moveTo(target, event);
  };
  const filled = grow && open && files.length > 0;
  const header = (
    <button
      type="button"
      id={headerId}
      aria-label={`${open ? "Collapse" : "Expand"} ${title.toLowerCase()}`}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      onKeyDown={headerMenu === undefined ? undefined : openMenu}
      className={cn(
        "relative flex h-8 min-w-0 flex-auto cursor-default items-center gap-2 rounded-control px-1.5 text-left text-body outline-none select-none hover:bg-sidebar-accent/50 focus-visible:ring-1 focus-visible:ring-sidebar-ring",
        look.className,
      )}
    >
      <look.Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="flex min-w-0">
        <span className="truncate">{title}</span>
        <span className="shrink-0 whitespace-pre">{` (${files.length})`}</span>
      </span>
      {headerActions ? null : (
        <span
          aria-hidden="true"
          className="h-px min-w-3 flex-1 bg-current opacity-40"
        />
      )}
      <IconChevronDown
        aria-hidden="true"
        className={`ml-auto size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
      />
    </button>
  );
  return (
    <section
      aria-label={name}
      onFocus={({ target }) => {
        const key = target.dataset["fileRow"];
        if (key !== undefined) setFocusedKey(key);
      }}
      onKeyDown={handleKeyDown}
      className={cn("flex min-h-0 flex-col", filled ? "flex-1" : "shrink")}
    >
      <div
        className={cn(
          "mx-1 flex shrink-0 items-center gap-0.5",
          filter && "flex-wrap",
        )}
      >
        {headerMenu === undefined ? (
          header
        ) : (
          <ContextMenu>
            <ContextMenuTrigger render={header} />
            <ContextMenuContent className="w-max min-w-40">
              <ActionMenuItems actions={headerMenu} />
            </ContextMenuContent>
          </ContextMenu>
        )}
        {headerActions}
      </div>
      {notice?.(open)}
      <div
        ref={scrollRef}
        className={cn("min-h-0 overflow-auto px-1", filled && "flex-1")}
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
                className={cn(
                  "group absolute inset-x-0 flex items-center gap-2 rounded-control pr-1 text-body select-none has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-sidebar-ring has-[:focus-visible]:ring-inset",
                  chosen(row)
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-sidebar-foreground hover:bg-sidebar-accent/75 hover:text-sidebar-accent-foreground",
                  current?.(row) &&
                    "before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary",
                  inside(row.key) && "rounded-none",
                  inside(row.key) && !chosen(row) && "bg-sidebar-accent/35",
                  row.key === folder && below && "rounded-b-none",
                  inside(row.key) && !below && "rounded-b-control",
                )}
                style={{
                  height: item.size,
                  transform: `translateY(${item.start}px)`,
                  paddingLeft:
                    (row.file === undefined ? 6 : 10) + row.depth * 18,
                }}
              >
                {children(row, {
                  rows,
                  index: item.index,
                  collapsed,
                  toggle,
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
        {open && files.length > 0 && rows.length === 0 ? (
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

function openMenu(event: KeyboardEvent<HTMLElement>) {
  if (!isContextMenuKey(event)) return;
  event.preventDefault();
  openContextMenuAt(event.target instanceof Element ? event.target : null);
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
  if (row.file !== undefined) return <FileIcon path={row.key} />;
  const closed = collapsed.has(row.key);
  const Folder = closed ? IconFolder : IconFolderOpen;
  return (
    <>
      <IconChevronDown
        aria-hidden="true"
        className={`size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none ${closed ? "-rotate-90" : ""}`}
        onClick={
          onToggle === undefined
            ? undefined
            : (event) => {
                event.stopPropagation();
                onToggle();
              }
        }
      />
      <Folder aria-hidden="true" className="size-3.5 shrink-0" />
    </>
  );
}

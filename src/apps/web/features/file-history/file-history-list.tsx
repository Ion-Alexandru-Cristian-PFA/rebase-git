import { IconGitCommit } from "@tabler/icons-react";
import { type Range, useVirtualizer } from "@tanstack/react-virtual";
import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import type { FileHistoryEntry } from "#contracts/file-history/file-history.contract.ts";
import {
  type Action,
  ActionMenuItems,
  keyAction,
  runAction,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { LineCounts } from "#web/features/file-diff/file-row-name.tsx";
import { listKeyIndex } from "#web/lib/list-key-index.ts";
import { pinnedRange } from "#web/lib/pinned-range.ts";

const rowHeight = 44;

export function HistoryList({
  entries,
  active,
  complete,
  loading,
  onSelect,
  onOpenDetails,
  onLoadMore,
  actionsFor,
  onMenuClose,
}: {
  readonly entries: readonly FileHistoryEntry[];
  readonly active: FileHistoryEntry;
  readonly complete: boolean;
  readonly loading: boolean;
  readonly onSelect: (entry: FileHistoryEntry) => void;
  readonly onOpenDetails: ((oid: string) => void) | undefined;
  readonly onLoadMore: () => void;
  readonly actionsFor: (entry: FileHistoryEntry) => readonly Action[];
  readonly onMenuClose: () => void;
}) {
  const listId = useId();
  const rowId = (oid: string) => `${listId}-${oid}`;
  const viewport = useRef<HTMLDivElement>(null);
  const rowKey = useCallback(
    (index: number) => entries[index]?.oid ?? index,
    [entries],
  );
  const activeIndex = entries.indexOf(active);
  const withActive = useCallback(
    (range: Range) => pinnedRange(range, [activeIndex]),
    [activeIndex],
  );
  const rows = useVirtualizer({
    count: entries.length,
    getScrollElement: () => viewport.current,
    getItemKey: rowKey,
    estimateSize: () => rowHeight,
    rangeExtractor: withActive,
    overscan: 8,
  });
  const revealActive = useEffectEvent(() =>
    rows.scrollToIndex(activeIndex, { align: "center" }),
  );
  const listed = activeIndex >= 0;
  useLayoutEffect(() => {
    if (listed) revealActive();
  }, [listed]);
  const items = rows.getVirtualItems();
  const lastShown = rows.range?.endIndex ?? -1;
  const loadMore = useEffectEvent(onLoadMore);
  useEffect(() => {
    if (!complete && !loading && lastShown >= entries.length - 1) loadMore();
  }, [complete, loading, entries.length, lastShown]);

  const moveTo = (index: number) => {
    const next = entries[index];
    if (next === undefined) return;
    onSelect(next);
    rows.scrollToIndex(index);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = listKeyIndex(event.key, activeIndex, entries.length);
    if (isContextMenuKey(event))
      openContextMenuAt(document.getElementById(rowId(active.oid)));
    else if (target !== undefined) moveTo(target);
    else if (!runAction(keyAction(actionsFor(active), event))) return;
    event.preventDefault();
  };
  const rowAt = (event: MouseEvent<HTMLElement>) => {
    const oid = (event.target as Element)
      .closest("[data-oid]")
      ?.getAttribute("data-oid");
    return entries.find((candidate) => candidate.oid === oid);
  };
  const selectRow = (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    const row = rowAt(event);
    if (row !== undefined) onSelect(row);
    else if (event.type === "contextmenu") event.stopPropagation();
  };
  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar pb-1">
      <div className="mx-1 mt-1 flex h-8 shrink-0 items-center gap-2 px-1.5 text-body text-sidebar-foreground">
        <IconGitCommit aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">
          Commits ({entries.length.toLocaleString()}
          {complete ? "" : "+"})
        </span>
        <span
          aria-hidden="true"
          className="h-px min-w-3 flex-1 bg-current opacity-40"
        />
      </div>
      <ContextMenu
        onOpenChange={(open) => {
          if (!open) onMenuClose();
        }}
      >
        <ContextMenuTrigger
          render={
            <div
              ref={viewport}
              aria-activedescendant={rowId(active.oid)}
              aria-label="Commits"
              className="min-h-0 flex-1 overflow-y-auto px-1 outline-none focus-visible:ring-1 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
              onClick={selectRow}
              onContextMenuCapture={selectRow}
              onDoubleClick={(event) => {
                const row = rowAt(event);
                if (row !== undefined) onOpenDetails?.(row.oid);
              }}
              onKeyDown={onKeyDown}
              role="listbox"
              tabIndex={0}
            >
              <div className="relative" style={{ height: rows.getTotalSize() }}>
                {items.map((item) => {
                  const row = entries[item.index];
                  if (row === undefined) return null;
                  return (
                    <HistoryRow
                      key={item.key}
                      id={rowId(row.oid)}
                      entry={row}
                      chosen={row === active}
                      top={item.start}
                      position={item.index + 1}
                      size={complete ? entries.length : -1}
                    />
                  );
                })}
              </div>
            </div>
          }
        />
        <ContextMenuContent className="w-max min-w-48 max-w-md">
          <ActionMenuItems actions={actionsFor(active)} />
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

function HistoryRow({
  id,
  entry,
  chosen,
  top,
  position,
  size,
}: {
  readonly id: string;
  readonly entry: FileHistoryEntry;
  readonly chosen: boolean;
  readonly top: number;
  readonly position: number;
  readonly size: number;
}) {
  return (
    <div
      aria-posinset={position}
      aria-selected={chosen}
      aria-setsize={size}
      style={{ transform: `translateY(${top}px)` }}
      className={`absolute inset-x-0 top-0 flex h-11 cursor-default flex-col justify-center rounded-control pr-1 pl-2.5 text-body select-none ${
        chosen
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent/75 hover:text-sidebar-accent-foreground"
      }`}
      data-oid={entry.oid}
      id={id}
      role="option"
      tabIndex={-1}
    >
      <span className="truncate leading-tight">{entry.subject}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-meta leading-tight text-muted-foreground">
        <span className="min-w-0 truncate">{entry.author}</span>
        <span className="shrink-0">{dateLabel(entry.authoredAt)}</span>
        <span className="shrink-0">{entry.oid.slice(0, 8)}</span>
        <StatusHint entry={entry} />
        {entry.status === "D" ? null : (
          <LineCounts className="ml-auto shrink-0" lines={entry.lines} />
        )}
      </span>
    </div>
  );
}

function StatusHint({ entry }: { readonly entry: FileHistoryEntry }) {
  if (entry.previousPath !== null)
    return (
      <span className="min-w-0 truncate text-info">
        ← {entry.previousPath.split("/").slice(-2).join("/")}
      </span>
    );
  if (entry.status === "A") return <span className="text-success">Added</span>;
  if (entry.status === "D")
    return <span className="text-destructive">Deleted</span>;
  return null;
}

const thisYear = new Date().getFullYear();
const shortDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
});
const longDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function dateLabel(seconds: number) {
  const date = new Date(seconds * 1_000);
  return (date.getFullYear() === thisYear ? shortDate : longDate).format(date);
}

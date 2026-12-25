import { type Range, useVirtualizer } from "@tanstack/react-virtual";
import {
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useMemo,
  useRef,
} from "react";
import { rowElementId } from "#web/features/branches-sidebar/branches-sidebar-rows.tsx";
import {
  type BranchesSidebarItem,
  estimateItemHeight,
  firstDockedIndex,
  isSectionItem,
  rowHeight,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import {
  type PlacedRow,
  useRowMotion,
} from "#web/features/branches-sidebar/row-motion.ts";
import { pinnedRange } from "#web/lib/pinned-range.ts";
import { useHeight } from "#web/lib/use-height.ts";

export interface DockedSections {
  readonly showRows: (rowId: string) => boolean;
  readonly revealAny: (rowIds: readonly string[]) => boolean;
}

type RenderItem = (item: BranchesSidebarItem) => ReactNode;

export const treeElementId = "branches-tree";
const overscanRows = 12;
const listPadding = 8;

export function DockedTree({
  activeRowId,
  busy,
  children,
  editedRowId,
  items,
  onKeyDown,
  renderItem,
  sections,
  treeRef,
}: {
  readonly activeRowId: string | undefined;
  readonly busy: boolean;
  readonly children: ReactNode;
  readonly editedRowId: string | undefined;
  readonly items: readonly BranchesSidebarItem[];
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly renderItem: RenderItem;
  readonly sections: Ref<DockedSections>;
  readonly treeRef: Ref<HTMLDivElement>;
}): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const viewportHeight = useHeight(scrollRef);
  const headers = useMemo(() => sectionIndexes(items), [items]);
  const dockIndex = useMemo(() => firstDockedIndex(items), [items]);
  const activeIndex = items.findIndex((item) => item.id === activeRowId);
  const draftIndex = items.findIndex((item) => item.kind === "draft");
  const rangeExtractor = useCallback(
    (range: Range) => pinnedRange(range, [...headers, activeIndex, draftIndex]),
    [activeIndex, draftIndex, headers],
  );
  const virtualizer = useVirtualizer({
    count: items.length,
    estimateSize: (index) => estimateItemHeight(items[index]),
    getItemKey: (index) => {
      const id = items[index]?.id;
      return id === undefined ? index : id === editedRowId ? `edit:${id}` : id;
    },
    getScrollElement: () => scrollRef.current,
    overscan: overscanRows,
    paddingEnd: listPadding,
    rangeExtractor,
    scrollPaddingEnd:
      Math.max(
        headersAfter(headers, activeIndex),
        headersAfter(headers, draftIndex),
      ) * rowHeight,
    scrollPaddingStart: rowHeight,
  });
  const total = virtualizer.getTotalSize();
  const gap = dockIndex > 0 ? Math.max(0, viewportHeight - total) : 0;
  const placed = virtualizer
    .getVirtualItems()
    .flatMap(({ index, key, size, start }): PlacedRow[] => {
      const item = items[index];
      return item === undefined
        ? []
        : [
            {
              index,
              item,
              key,
              size,
              start: dockIndex > 0 && index >= dockIndex ? start + gap : start,
            },
          ];
    });
  const viewport = {
    height: viewportHeight,
    top: virtualizer.scrollOffset ?? 0,
  };
  useRowMotion(listRef, items, placed, viewport);

  const draftHeight = placed.find(({ index }) => index === draftIndex)?.size;
  const showDraft = useEffectEvent(() => virtualizer.scrollToIndex(draftIndex));
  useEffect(() => {
    if (draftHeight !== undefined) showDraft();
  }, [draftHeight]);

  const shown = useRef<{
    rowId: string | undefined;
    visible: boolean;
    removed: boolean;
  }>({ rowId: undefined, visible: false, removed: false });
  const expansions = useRef<ReadonlyMap<string, boolean>>(new Map());
  const drafting = draftIndex >= 0;
  const wasDrafting = useRef(false);
  const revealedRow = useRef<string>(undefined);
  useEffect(() => {
    const previous = expansions.current;
    expansions.current = new Map(
      items.filter(isSectionItem).map((item) => [item.id, item.row.expanded]),
    );
    const draftOpened = drafting && !wasDrafting.current;
    wasDrafting.current = drafting;
    const revealed = revealedRow.current;
    revealedRow.current = undefined;
    if (draftOpened) return;
    const toggled = items.findIndex(
      (item) =>
        isSectionItem(item) &&
        previous.has(item.id) &&
        previous.get(item.id) !== item.row.expanded,
    );
    const header = virtualizer
      .getVirtualItems()
      .find(({ index }) => index === toggled);
    const top = virtualizer.scrollOffset ?? 0;
    const height = virtualizer.scrollRect?.height ?? 0;
    if (
      header !== undefined &&
      (header.start < top || header.end > top + height)
    ) {
      virtualizer.scrollToOffset(header.start);
      return;
    }
    const nextHeader = headers.find((index) => index > toggled) ?? items.length;
    const firstRow = virtualizer.measurementsCache[toggled + 1];
    const lastRow = virtualizer.measurementsCache[nextHeader - 1];
    const visibleEnd = height - headersAfter(headers, toggled) * rowHeight;
    if (
      header !== undefined &&
      nextHeader > toggled + 1 &&
      !(activeIndex > toggled && activeIndex < nextHeader) &&
      firstRow !== undefined &&
      lastRow !== undefined &&
      firstRow.end > top + visibleEnd
    ) {
      virtualizer.scrollToOffset(
        Math.min(header.start, lastRow.end - visibleEnd),
      );
      return;
    }
    const scrolledAway =
      (shown.current.rowId === activeRowId || shown.current.removed) &&
      !shown.current.visible;
    if (activeIndex >= 0 && !scrolledAway && revealed !== activeRowId)
      virtualizer.scrollToIndex(activeIndex, { align: "auto" });
  }, [activeIndex, activeRowId, drafting, headers, items, virtualizer]);
  useEffect(() => {
    if (
      activeRowId !== undefined &&
      activeIndex < 0 &&
      shown.current.rowId === activeRowId
    ) {
      shown.current.removed = true;
      return;
    }
    const active = placed.find(({ index }) => index === activeIndex);
    shown.current = {
      rowId: activeRowId,
      visible:
        active === undefined ||
        (active.start + active.size > viewport.top &&
          active.start < viewport.top + viewportHeight),
      removed: false,
    };
  });

  useImperativeHandle(sections, () => ({
    revealAny: (rowIds) => {
      const inSight = (rowIndex: number) => {
        const row = placed.find(({ index }) => index === rowIndex);
        if (row === undefined) return false;
        const middle = row.start + row.size / 2 - viewport.top;
        const end =
          viewportHeight - headersAfter(headers, rowIndex) * rowHeight;
        return middle > rowHeight && middle < end;
      };
      const indexes = rowIds
        .map((rowId) => items.findIndex(({ id }) => id === rowId))
        .filter((index) => index >= 0);
      const [first] = indexes;
      if (first === undefined || indexes.some(inSight)) return false;
      virtualizer.scrollToIndex(first, { align: "auto" });
      return true;
    },
    showRows: (rowId) => {
      const header = items.findIndex((item) => item.id === rowId);
      const end = headers.find((index) => index > header) ?? items.length;
      const top = virtualizer.scrollOffset ?? 0;
      const height = virtualizer.scrollRect?.height ?? 0;
      const first = virtualizer.measurementsCache[header + 1];
      const last = virtualizer.measurementsCache[end - 1];
      if (
        end === header + 1 ||
        first === undefined ||
        last === undefined ||
        (last.end > top + rowHeight &&
          first.start <
            top + height - headersAfter(headers, header) * rowHeight)
      )
        return false;
      revealedRow.current = rowId;
      virtualizer.scrollToOffset(first.start - rowHeight);
      return true;
    },
  }));

  let cursor = 0;
  return (
    <div
      aria-activedescendant={
        activeRowId === undefined ? undefined : rowElementId(activeRowId)
      }
      aria-busy={busy}
      aria-label="Branches"
      aria-multiselectable="true"
      className={`group/tree flex min-h-0 flex-1 flex-col outline-none focus-ring ${busy ? "cursor-progress opacity-60" : ""}`}
      id={treeElementId}
      onKeyDown={onKeyDown}
      ref={treeRef}
      role="tree"
      tabIndex={0}
    >
      {children}
      <div
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        ref={scrollRef}
        tabIndex={-1}
      >
        <div
          className="relative w-full"
          ref={listRef}
          style={{ height: total + gap }}
        >
          {placed.flatMap((row) => {
            const space = row.start - cursor;
            cursor = row.start + row.size;
            const pinned = isSectionItem(row.item);
            return [
              space > 0 ? (
                <div
                  aria-hidden="true"
                  key={`space:${row.item.id}`}
                  style={{ height: space }}
                />
              ) : null,
              <div
                className={`bg-sidebar ${pinned ? "sticky z-10" : ""}`}
                data-index={row.index}
                key={row.key}
                ref={
                  row.item.kind === "row" && row.item.id !== editedRowId
                    ? undefined
                    : virtualizer.measureElement
                }
                style={
                  pinned
                    ? {
                        bottom: headersAfter(headers, row.index) * rowHeight,
                        top: 0,
                      }
                    : undefined
                }
              >
                {renderItem(row.item)}
              </div>,
            ];
          })}
        </div>
      </div>
    </div>
  );
}

function sectionIndexes(items: readonly BranchesSidebarItem[]): number[] {
  return items.flatMap((item, index) => (isSectionItem(item) ? [index] : []));
}

function headersAfter(headers: readonly number[], index: number): number {
  return index < 0 ? 0 : headers.filter((header) => header > index).length;
}

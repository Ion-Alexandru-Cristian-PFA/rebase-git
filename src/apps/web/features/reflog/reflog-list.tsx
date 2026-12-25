import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import {
  type Range,
  useVirtualizer,
  type Virtualizer,
} from "@tanstack/react-virtual";
import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReflogEntry } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import {
  type Action,
  ActionMenuItems,
  runAction,
  runKeyAction,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import {
  dayHeadings,
  type ReflogRow,
  reflogRows,
  timeLabel,
} from "#web/features/reflog/reflog-rows.ts";
import { useNow } from "#web/lib/age-label.ts";
import { listKeyIndex } from "#web/lib/list-key-index.ts";
import { pinnedRange } from "#web/lib/pinned-range.ts";

const rowHeight = 28;
const headingHeight = 30;
export function ReflogList({
  entries,
  status,
  truncated,
  actionsFor,
  onSelect,
}: {
  readonly entries: readonly ReflogEntry[] | undefined;
  readonly status: "pending" | "error" | "success";
  readonly truncated: boolean;
  readonly actionsFor: (row: ReflogRow) => readonly Action[];
  readonly onSelect: (oid: string) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string>();
  const viewport = useRef<HTMLDivElement>(null);
  const rows = useMemo(
    () => (entries === undefined ? [] : reflogRows(entries, expanded)),
    [entries, expanded],
  );
  const now = useNow();
  const headings = useMemo(() => dayHeadings(rows, now), [rows, now]);
  const rowKey = useCallback(
    (index: number) => rows[index]?.id ?? index,
    [rows],
  );
  const active = rows.find((row) => row.id === activeId) ?? rows[0];
  const activeIndex = active === undefined ? -1 : rows.indexOf(active);
  const withActive = useCallback(
    (range: Range) => pinnedRange(range, [activeIndex]),
    [activeIndex],
  );
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewport.current,
    getItemKey: rowKey,
    estimateSize: (index) =>
      headings[index] === undefined ? rowHeight : rowHeight + headingHeight,
    rangeExtractor: withActive,
    overscan: 8,
  });

  const toggleGroup = (row: ReflogRow, open: boolean) => {
    if (row.group === undefined || row.group.expanded === open) return;
    setExpanded((previous) => {
      const next = new Set(previous);
      if (open) next.add(row.id);
      else next.delete(row.id);
      return next;
    });
  };

  const select = (row: ReflogRow) => {
    setActiveId(row.id);
    onSelect(row.oid);
  };
  const moveTo = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    select(row);
    virtual.scrollToIndex(index);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (active === undefined) return;
    const target = listKeyIndex(event, activeIndex, rows.length);
    if (isContextMenuKey(event))
      openContextMenuAt(document.getElementById(rowElementId(active.id)));
    else if (target !== undefined) moveTo(target);
    else if (event.key === "ArrowRight") toggleGroup(active, true);
    else if (event.key === "ArrowLeft") toggleGroup(active, false);
    else if (
      !runKeyAction(
        actionsFor(active),
        event,
        document.getElementById(rowElementId(active.id)),
      )
    )
      return;
    event.preventDefault();
  };

  const rowAt = (event: MouseEvent<HTMLElement>) => {
    const id = (event.target as Element)
      .closest("[data-row-id]")
      ?.getAttribute("data-row-id");
    return rows.find((row) => row.id === id);
  };
  const selectRow = (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    const row = rowAt(event);
    if (row !== undefined) select(row);
    else if (event.type === "contextmenu") event.stopPropagation();
  };
  const openRow = (event: MouseEvent<HTMLElement>) => {
    const row = rowAt(event);
    if (row === undefined || (event.target as Element).closest("button"))
      return;
    runAction(actionsFor(row).find(({ id }) => id === "openDetails"));
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            ref={viewport}
            aria-activedescendant={
              active === undefined ? undefined : rowElementId(active.id)
            }
            aria-label="Reflog entries"
            className="min-h-0 flex-1 overflow-y-auto py-1 text-body outline-none"
            onClick={selectRow}
            onContextMenuCapture={selectRow}
            onDoubleClick={openRow}
            onKeyDown={handleKeyDown}
            role="tree"
            tabIndex={0}
          >
            <ReflogRows
              virtual={virtual}
              headings={headings}
              activeId={active?.id}
              onToggle={toggleGroup}
              rows={rows}
              status={status}
            />
            {truncated ? (
              <p className="px-3 pt-2 text-meta text-muted-foreground">
                Newest 2,000
              </p>
            ) : null}
          </div>
        }
      />
      <ContextMenuContent className="w-auto min-w-64">
        {active === undefined ? null : (
          <ActionMenuItems actions={actionsFor(active)} />
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function ReflogRows({
  virtual,
  headings,
  rows,
  activeId,
  status,
  onToggle,
}: {
  readonly virtual: Virtualizer<HTMLDivElement, Element>;
  readonly headings: readonly (string | undefined)[];
  readonly rows: readonly ReflogRow[];
  readonly activeId: string | undefined;
  readonly status: "pending" | "error" | "success";
  readonly onToggle: (row: ReflogRow, open: boolean) => void;
}) {
  if (rows.length === 0)
    return (
      <div className="px-4 py-6 text-muted-foreground">
        {status === "pending" ? null : status === "error" ? (
          <p>The reflog could not be read.</p>
        ) : (
          <p className="text-foreground">No reflog entries</p>
        )}
      </div>
    );
  return (
    <div className="relative" style={{ height: virtual.getTotalSize() }}>
      {virtual.getVirtualItems().map((item) => {
        const row = rows[item.index];
        if (row === undefined) return null;
        const heading = headings[item.index];
        return (
          <div
            key={item.key}
            className="absolute inset-x-0 top-0"
            style={{ transform: `translateY(${item.start}px)` }}
          >
            {heading === undefined ? null : (
              <p
                aria-hidden="true"
                className="flex h-7.5 items-end px-3 pb-1 text-meta font-medium text-muted-foreground"
              >
                {heading}
              </p>
            )}
            <div
              aria-expanded={row.group?.expanded}
              aria-level={row.nested ? 2 : 1}
              aria-selected={row.id === activeId}
              className={`grid h-7 cursor-default grid-cols-[14px_5rem_minmax(0,1fr)_auto_3.75rem] items-center gap-2 pr-3 whitespace-nowrap select-none aria-selected:bg-(--cursor) ${row.nested ? "pl-8 text-muted-foreground" : "pl-3"}`}
              data-row-id={row.id}
              id={rowElementId(row.id)}
              role="treeitem"
              tabIndex={-1}
            >
              <RowMarker onToggle={onToggle} row={row} />
              <span className="font-mono text-meta text-muted-foreground">
                {row.action}
              </span>
              <span className="flex min-w-0 gap-2">
                <span className="truncate">{row.description}</span>
                {row.orphaned && row.id === activeId ? (
                  <span aria-hidden="true" className="shrink-0 text-(--lane-2)">
                    On no branch
                  </span>
                ) : null}
              </span>
              <span className="text-right font-mono text-meta text-muted-foreground">
                {row.range}
              </span>
              <span className="text-right text-meta text-muted-foreground">
                {row.nested ? "" : timeLabel(row.recordedAt)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function RowMarker({
  row,
  onToggle,
}: {
  readonly row: ReflogRow;
  readonly onToggle: (row: ReflogRow, open: boolean) => void;
}) {
  const group = row.group;
  if (group !== undefined)
    return (
      <button
        aria-label={group.expanded ? "Collapse steps" : "Expand steps"}
        className="grid size-3.5 place-items-center text-muted-foreground"
        onClick={() => onToggle(row, !group.expanded)}
        tabIndex={-1}
        type="button"
      >
        {group.expanded ? (
          <IconChevronDown aria-hidden="true" className="size-3.5" />
        ) : (
          <IconChevronRight aria-hidden="true" className="size-3.5" />
        )}
      </button>
    );
  return row.orphaned ? (
    <span
      aria-label="Only the reflog reaches this commit"
      className="size-[7px] justify-self-center rounded-full border-[1.5px] border-(--lane-2)"
      role="img"
    />
  ) : (
    <span
      aria-hidden="true"
      className="size-[7px] justify-self-center rounded-full bg-muted-foreground/55"
    />
  );
}

function rowElementId(id: string) {
  return `reflog-row-${id.replace(".", "-")}`;
}

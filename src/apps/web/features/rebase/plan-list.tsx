import { IconChevronDown } from "@tabler/icons-react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import type { PlanAction } from "#contracts/repository-operations/repository-operations.contract.ts";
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
import { folds, type PlanRow } from "#web/features/rebase/rebase-plan.ts";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { cn } from "#web/lib/utils.ts";

const planActions: readonly (readonly [PlanAction, string])[] = [
  ["pick", "Pick"],
  ["reword", "Reword"],
  ["edit", "Edit"],
  ["squash", "Squash"],
  ["fixup", "Fixup"],
  ["drop", "Drop"],
];

const rowHeight = 28;
const listPadding = 4;

export const actionColors: Readonly<Record<PlanAction, string>> = {
  pick: "text-muted-foreground",
  reword: "text-info",
  edit: "text-warning",
  squash: "text-special",
  fixup: "text-special",
  drop: "text-destructive",
};

export function PlanList({
  rows,
  selected,
  invalid,
  subjects,
  disabled,
  select,
  move,
  apply,
  openMessage,
}: {
  readonly rows: readonly PlanRow[];
  readonly selected: number;
  readonly invalid: number | undefined;
  readonly subjects: Readonly<Record<string, string | undefined>>;
  readonly disabled: boolean;
  readonly select: (index: number) => void;
  readonly move: (from: number, to: number) => void;
  readonly apply: (index: number, action: PlanAction) => void;
  readonly openMessage: (() => void) | undefined;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number>();
  const [over, setOver] = useState<number>();
  const activeCommit = rows[selected]?.commit;
  const activeId =
    activeCommit === undefined ? undefined : `rebase-plan-${activeCommit}`;
  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: () => rowHeight,
    paddingStart: listPadding,
    paddingEnd: listPadding,
    getScrollElement: () => list.current,
    overscan: 8,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      if (selected < rows.length && !indexes.includes(selected))
        indexes.push(selected);
      return indexes.sort((left, right) => left - right);
    },
  });
  useLayoutEffect(() => list.current?.focus({ preventScroll: true }), []);
  useLayoutEffect(() => {
    if (selected < rows.length)
      virtualizer.scrollToIndex(selected, { align: "auto" });
  }, [virtualizer, selected, rows.length]);
  const rowActions = (index: number): readonly Action[] => {
    const editable = rows[index]?.merge === false && !disabled;
    return [
      ...planActions.map(([id, label]) => ({
        id,
        label,
        keys: shortcutKeys(id),
        enabled: editable,
        run: () => apply(index, id),
      })),
      {
        id: "up",
        label: "Move up",
        keys: shortcutKeys("moveUp"),
        group: "edit" as const,
        enabled: editable && index > 0,
        run: () => move(index, index - 1),
      },
      {
        id: "down",
        label: "Move down",
        keys: shortcutKeys("moveDown"),
        group: "edit" as const,
        enabled: editable && index < rows.length - 1,
        run: () => move(index, index + 1),
      },
    ];
  };
  const openActions = () => {
    if (activeId !== undefined)
      openContextMenuAt(document.getElementById(activeId));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isContextMenuKey(event)) {
      event.preventDefault();
      openActions();
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    const target = event.altKey
      ? undefined
      : {
          ArrowUp: selected - 1,
          ArrowDown: selected + 1,
          Home: 0,
          End: rows.length - 1,
        }[event.key];
    if (target !== undefined) select(target);
    else if (event.key === "Enter") (openMessage ?? openActions)();
    else if (!runAction(keyAction(rowActions(selected), event))) return;
    event.preventDefault();
  };
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) list.current?.focus();
      }}
    >
      <ContextMenuTrigger
        render={
          <div
            ref={list}
            role="listbox"
            aria-label="Plan"
            tabIndex={0}
            aria-activedescendant={activeId}
            className="min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => list.current?.focus()}
            onKeyDown={onKeyDown}
            onDragOver={(event) => {
              if (!disabled && dragging !== undefined) event.preventDefault();
            }}
            onDragLeave={({ currentTarget, relatedTarget }) => {
              if (
                !(relatedTarget instanceof Node) ||
                !currentTarget.contains(relatedTarget)
              )
                setOver(undefined);
            }}
            onDrop={() => {
              if (!disabled && dragging !== undefined && over !== undefined)
                move(dragging, over);
            }}
            onContextMenuCapture={(event) => {
              if (offRow(event.target)) {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
            onTouchStartCapture={(event) => {
              if (offRow(event.target)) event.stopPropagation();
            }}
          />
        }
      >
        <div
          className="relative"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map(({ index, start }) => {
            const row = rows[index];
            if (row === undefined) return null;
            return (
              <div
                key={row.commit}
                id={`rebase-plan-${row.commit}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === selected}
                aria-posinset={index + 1}
                aria-setsize={rows.length}
                aria-invalid={index === invalid}
                draggable={!row.merge && !disabled}
                data-drop={
                  dragging === undefined || index !== over || over === dragging
                    ? undefined
                    : over < dragging
                      ? "above"
                      : "below"
                }
                onPointerDown={() => select(index)}
                onContextMenu={() => select(index)}
                onDragStart={() => setDragging(index)}
                onDragEnter={() => setOver(index)}
                onDragEnd={() => {
                  setDragging(undefined);
                  setOver(undefined);
                  list.current?.focus();
                }}
                style={{ transform: `translateY(${start}px)` }}
                className={cn(
                  "absolute inset-x-0 top-0 flex h-7 cursor-default items-center gap-2 px-3 whitespace-nowrap after:pointer-events-none after:absolute after:inset-x-0 after:h-0.5 data-drop:after:bg-primary data-[drop=above]:after:-top-px data-[drop=below]:after:-bottom-px",
                  folds(row.action) &&
                    "pl-8 before:absolute before:top-1/2 before:bottom-0 before:left-4 before:w-2.5 before:rounded-tl-control before:border-border before:border-t before:border-l",
                  index === selected && "bg-accent/60",
                  index === invalid && "text-destructive",
                )}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  aria-haspopup="menu"
                  disabled={disabled || row.merge}
                  onClick={({ currentTarget }) =>
                    openContextMenuAt(currentTarget)
                  }
                  className={cn(
                    "-ml-1.5 flex h-6 w-17 shrink-0 items-center justify-between rounded-control px-1.5 font-mono text-badge enabled:hover:bg-accent",
                    actionColors[row.action],
                  )}
                >
                  {row.action}
                  {disabled || row.merge ? null : (
                    <IconChevronDown aria-hidden="true" className="size-3" />
                  )}
                </button>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    row.action === "drop" &&
                      "text-muted-foreground line-through",
                    subjects[row.commit] !== undefined && "text-info",
                  )}
                >
                  {subjects[row.commit] ?? row.subject}
                </span>
                {row.merge ? (
                  <span className="font-mono text-badge text-muted-foreground">
                    merge
                  </span>
                ) : null}
                <span className="font-mono text-badge text-muted-foreground">
                  {row.commit.slice(0, 8)}
                </span>
              </div>
            );
          })}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ActionMenuItems actions={rowActions(selected)} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function offRow(target: EventTarget) {
  return (
    !(target instanceof Element) || target.closest("[role=option]") === null
  );
}

import { IconChevronDown, IconGripVertical } from "@tabler/icons-react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import type { PlanAction } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type Action,
  ActionMenuItems,
  runKeyAction,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { scrollSideways } from "#web/components/ui/horizontal-scroll.tsx";
import {
  changedRows,
  foldReceiver,
  folds,
  foldsFromAbove,
  type PlanRange,
  type PlanRow,
  rangeFoldTarget,
} from "#web/features/rebase/rebase-plan.ts";
import {
  isShortcut,
  shortcutKeys,
} from "#web/features/shortcuts/shortcuts.tsx";
import { revealHiddenOption } from "#web/lib/reveal-option.ts";
import { useHeight } from "#web/lib/use-height.ts";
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
  range,
  invalid,
  subjects,
  disabled,
  select,
  selectAll,
  move,
  apply,
  openMessage,
  undo,
  redo,
}: {
  readonly undo: (() => void) | undefined;
  readonly redo: (() => void) | undefined;
  readonly rows: readonly PlanRow[];
  readonly selected: number;
  readonly range: PlanRange;
  readonly invalid: number | undefined;
  readonly subjects: Readonly<Record<string, string | undefined>>;
  readonly disabled: boolean;
  readonly select: (index: number, extend?: boolean) => void;
  readonly selectAll: () => void;
  readonly move: (range: PlanRange, to: number) => void;
  readonly apply: (action: PlanAction) => void;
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
  const height = useHeight(list);
  const group = {
    first: range.first,
    last: Math.max(range.last, foldReceiver(rows, range.last)),
  };
  const wanted =
    (group.last - group.first + 1) * rowHeight + 2 * listPadding <= height
      ? group
      : {
          first: selected,
          last: Math.max(selected, foldReceiver(rows, selected)),
        };
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null || selected >= rows.length) return;
    const start = wanted.first * rowHeight;
    const end = (wanted.last + 1) * rowHeight;
    const last = end + 2 * listPadding - height;
    element.scrollTop = Math.min(start, Math.max(element.scrollTop, last));
  }, [height, rows.length, selected, wanted.first, wanted.last]);
  const inRange = (index: number) =>
    index >= range.first && index <= range.last;
  const receivers = new Set(
    rows.flatMap((_, index) =>
      inRange(index) ? [foldReceiver(rows, index)] : [],
    ),
  );
  const receives = (index: number) =>
    receivers.has(index) && foldsFromAbove(rows, index);
  const canDrag = (index: number) =>
    !disabled &&
    (inRange(index)
      ? rows.slice(range.first, range.last + 1)
      : rows.slice(index, index + 1)
    ).every((row) => !row.merge);
  const rowActions = (): readonly Action[] => {
    const shown = rows.slice(range.first, range.last + 1);
    const editable = !disabled && shown.some((row) => !row.merge);
    const into = rangeFoldTarget(rows, range)?.commit.slice(0, 8);
    const rangeLabel = (id: PlanAction, label: string) => {
      const count = changedRows(rows, range, id);
      if (shown.length === 1 && folds(id)) {
        const receiver = foldReceiver(rows, range.first + 1);
        const sha = rows[receiver]?.commit.slice(0, 8);
        return receiver > range.first + 1 ? `${label} into ${sha}` : label;
      }
      if (shown.length === 1 || count === 0) return label;
      if (folds(id) && into !== undefined) return `${label} into ${into}`;
      return label;
    };
    const movable = editable && shown.every((row) => !row.merge);
    return [
      ...planActions.map(([id, label]) => ({
        id,
        label: rangeLabel(id, label),
        keys: shortcutKeys(id),
        ...(editable && folds(id) && changedRows(rows, range, id) === 0
          ? { enabled: false, reason: "Nothing older" }
          : { enabled: editable }),
        run: () => apply(id),
      })),
      {
        id: "up",
        label: "Move up",
        keys: shortcutKeys("moveUp"),
        group: "edit" as const,
        enabled: movable && range.first > 0,
        run: () => move(range, range.first - 1),
      },
      {
        id: "down",
        label: "Move down",
        keys: shortcutKeys("moveDown"),
        group: "edit" as const,
        enabled: movable && range.last < rows.length - 1,
        run: () => move(range, range.first + 1),
      },
      ...(
        [
          ["undoPlan", "Undo", undo],
          ["redoPlan", "Redo", redo],
        ] as const
      ).flatMap(([id, label, run]) =>
        run === undefined
          ? []
          : [
              {
                id,
                label,
                keys: shortcutKeys(id),
                group: "operation" as const,
                enabled: !disabled,
                run,
              },
            ],
      ),
    ];
  };
  const openActions = () => {
    if (activeId !== undefined)
      openContextMenuAt(document.getElementById(activeId));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row =
      activeId === undefined ? null : document.getElementById(activeId);
    if (isContextMenuKey(event)) {
      event.preventDefault();
      if (!revealHiddenOption(row)) openActions();
      return;
    }
    if (isShortcut("selectAll", event)) {
      event.preventDefault();
      selectAll();
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    const page = Math.max(1, Math.floor(height / rowHeight) - 1);
    const target = event.altKey
      ? undefined
      : {
          ArrowUp: selected - 1,
          ArrowDown: selected + 1,
          Home: 0,
          End: rows.length - 1,
          PageUp: Math.max(0, selected - page),
          PageDown: Math.min(rows.length - 1, selected + page),
        }[event.key];
    const subject = row?.querySelector("[data-subject]") ?? null;
    if (target !== undefined) {
      if (subject !== null) subject.scrollLeft = 0;
      select(target, event.shiftKey);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (event.altKey || event.shiftKey || subject === null) return;
      scrollSideways(subject, event.key === "ArrowLeft" ? -1 : 1);
    } else if (event.key === "Enter") {
      if (!event.repeat && !revealHiddenOption(row))
        (openMessage ?? openActions)();
    } else if (!runKeyAction(rowActions(), event, row)) return;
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
            aria-multiselectable="true"
            tabIndex={0}
            aria-activedescendant={activeId}
            className="group/plan min-h-0 flex-1 overflow-auto outline-none [@container_plan_(height<22rem)]:min-h-23 [@container_plan_(height<22rem)]:has-[+section]:flex-none [@container_plan_(height<22rem)]:has-[+section]:h-23"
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
              if (disabled || dragging === undefined || over === undefined)
                return;
              if (!inRange(dragging))
                move({ first: dragging, last: dragging }, over);
              else if (!inRange(over))
                move(
                  range,
                  over < range.first ? over : over - range.last + range.first,
                );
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
                aria-selected={inRange(index)}
                aria-posinset={index + 1}
                aria-setsize={rows.length}
                aria-invalid={index === invalid}
                draggable={canDrag(index)}
                data-drop={
                  dragging === undefined ||
                  index !== over ||
                  over === dragging ||
                  (inRange(dragging) && inRange(over))
                    ? undefined
                    : over < dragging
                      ? "above"
                      : "below"
                }
                onPointerDown={({ button, shiftKey }) => {
                  if (button === 0 && (shiftKey || !inRange(index)))
                    select(index, shiftKey);
                }}
                onPointerUp={({ button, shiftKey, target }) => {
                  if (
                    button === 0 &&
                    !shiftKey &&
                    !(target instanceof Element && target.closest("button"))
                  )
                    select(index);
                }}
                onContextMenu={() => {
                  if (!inRange(index)) select(index);
                }}
                onDragStart={() => setDragging(index)}
                onDragEnter={() => setOver(index)}
                onDragEnd={() => {
                  setDragging(undefined);
                  setOver(undefined);
                  list.current?.focus();
                }}
                style={{ transform: `translateY(${start}px)` }}
                className={cn(
                  "group absolute inset-x-1 top-0 rounded-control flex h-7 cursor-default items-center gap-2 pr-2 pl-3 whitespace-nowrap after:pointer-events-none after:absolute after:inset-x-0 after:h-0.5 data-drop:after:bg-primary data-[drop=above]:after:-top-px data-[drop=below]:after:-bottom-px",
                  inRange(index) &&
                    "bg-(--selected) [--muted-foreground:var(--popover-selected-muted)]",
                  index === selected &&
                    "group-focus/plan:bg-(--selected-focused) group-focus/plan:[--destructive:var(--popover-selected-destructive)]",
                  inRange(index) && index > range.first && "rounded-t-none",
                  inRange(index) && index < range.last && "rounded-b-none",
                )}
              >
                <IconGripVertical
                  aria-hidden="true"
                  className={cn(
                    "-ml-1 size-3.5 shrink-0 text-muted-foreground",
                    inRange(index)
                      ? undefined
                      : "invisible group-hover:visible [@media(hover:none)]:visible",
                    !canDrag(index) && "invisible!",
                  )}
                />
                {index === invalid ? null : folds(row.action) ? (
                  <FoldLine
                    className={
                      foldsFromAbove(rows, index)
                        ? "top-0 bottom-0 w-4 after:absolute after:top-1/2 after:left-0 after:w-full after:border-(--fold) after:border-t"
                        : "top-1/2 bottom-0 w-4 rounded-tl-control border-t"
                    }
                  />
                ) : !foldsFromAbove(rows, index) ? null : (
                  <FoldLine
                    className={
                      row.action === "drop"
                        ? "top-0 bottom-0"
                        : "top-0 h-1/2 w-1.5 rounded-bl-control border-b"
                    }
                  />
                )}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-haspopup="menu"
                  disabled={disabled || row.merge}
                  onClick={({ currentTarget }) =>
                    openContextMenuAt(currentTarget)
                  }
                  className={cn(
                    folds(row.action) ? "ml-3.5 w-18" : "w-21.5",
                    "flex h-6 shrink-0 items-center justify-between rounded-control px-1.5 font-mono text-meta font-medium enabled:hover:bg-accent",
                    row.merge
                      ? "text-muted-foreground"
                      : index === invalid
                        ? "text-destructive"
                        : actionColors[row.action],
                  )}
                >
                  {row.merge ? "flattened" : row.action}
                  {disabled || row.merge ? null : (
                    <IconChevronDown
                      aria-hidden="true"
                      className={cn(
                        "size-3.5",
                        index === selected
                          ? "text-foreground"
                          : "invisible text-muted-foreground group-hover:visible [@media(hover:none)]:visible",
                      )}
                    />
                  )}
                </button>
                <span
                  data-subject
                  className={cn(
                    "min-w-0 truncate",
                    "flex-1",
                    receives(index) && "font-semibold",
                    row.merge && "text-muted-foreground",
                    row.action === "drop" &&
                      !row.merge &&
                      "text-muted-foreground line-through",
                    subjects[row.commit] !== undefined && "text-info",
                  )}
                >
                  {subjects[row.commit] ?? row.subject}
                </span>
                <span className="font-mono text-meta text-muted-foreground [@container_plan_(width<36rem)]:hidden">
                  {row.commit.slice(0, 8)}
                </span>
              </div>
            );
          })}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ActionMenuItems actions={rowActions()} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function FoldLine({ className }: { readonly className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute left-[26px] border-(--fold) border-l [--fold:color-mix(in_srgb,var(--muted-foreground)_80%,transparent)]",
        className,
      )}
    />
  );
}

function offRow(target: EventTarget) {
  return (
    !(target instanceof Element) || target.closest("[role=option]") === null
  );
}

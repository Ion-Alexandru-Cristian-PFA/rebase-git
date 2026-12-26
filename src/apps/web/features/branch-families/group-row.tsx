import { IconDots, IconListTree } from "@tabler/icons-react";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { openContextMenuAt } from "#web/components/ui/context-menu.tsx";
import { RowMenu } from "#web/components/ui/row-menu.tsx";
import {
  Chevron,
  tintOf,
} from "#web/features/branch-families/branch-marks.tsx";
import {
  type DropTarget,
  dropRing,
} from "#web/features/branch-families/family-rows.tsx";
import {
  type BranchesSidebarGroupRow,
  groupRowHeight,
} from "#web/features/branch-families/family-tree.ts";
import { cn } from "#web/lib/utils.ts";

export function GroupRow({
  actions,
  className,
  drop: { over, ...drag },
  elementId,
  onActivate,
  onToggle,
  row,
}: {
  readonly actions: () => readonly Action[];
  readonly className: string;
  readonly drop: DropTarget;
  readonly elementId: string;
  readonly onActivate: () => void;
  readonly onToggle: () => void;
  readonly row: BranchesSidebarGroupRow;
}) {
  return (
    <div {...drag} className="pb-px" style={{ height: groupRowHeight }}>
      <RowMenu actions={actions}>
        <div
          className={cn(
            "group relative flex h-full items-center rounded-control",
            className,
            over && dropRing,
          )}
        >
          <button
            aria-expanded={row.expanded}
            aria-label={`${row.name}, group of ${row.members.length.toLocaleString()}`}
            aria-level={row.level}
            aria-posinset={row.position}
            aria-setsize={row.setSize}
            className="flex h-full min-w-0 flex-1 cursor-default items-center gap-2 pr-2.5 pl-1.5 text-left text-control font-medium outline-none select-none"
            id={elementId}
            onClick={() => {
              onActivate();
              onToggle();
            }}
            onContextMenu={onActivate}
            role="treeitem"
            tabIndex={-1}
            type="button"
          >
            <span className="grid w-4 place-items-center text-muted-foreground">
              <Chevron expanded={row.expanded} />
            </span>
            <IconListTree
              aria-hidden="true"
              className="size-4 shrink-0"
              style={{ color: tintOf(row.name) }}
            />
            <span className="min-w-0 truncate">{row.name}</span>
            <span className="ml-auto min-w-3 text-right text-meta font-normal text-muted-foreground tabular-nums group-hover:invisible pointer-coarse:invisible">
              {row.members.length.toLocaleString()}
            </span>
          </button>
          <button
            aria-label={`Actions for ${row.name}`}
            className="absolute right-1 grid size-6 place-items-center rounded-control text-muted-foreground opacity-0 outline-none group-hover:opacity-100 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground pointer-coarse:opacity-100"
            onClick={() => {
              onActivate();
              openContextMenuAt(document.getElementById(elementId));
            }}
            tabIndex={-1}
            type="button"
          >
            <IconDots aria-hidden="true" className="size-4" />
          </button>
        </div>
      </RowMenu>
    </div>
  );
}

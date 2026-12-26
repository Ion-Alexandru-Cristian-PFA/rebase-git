import { IconChevronDown, IconDots } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { BranchGroupName } from "#contracts/branch-details/branch-details.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { openContextMenuAt } from "#web/components/ui/context-menu.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { RowMenu } from "#web/components/ui/row-menu.tsx";
import type {
  BranchGrouping,
  GroupEdit,
} from "#web/features/branch-details/branch-grouping.ts";
import {
  DropMark,
  type DropTarget,
} from "#web/features/branch-details/detailed-row.tsx";
import {
  type BranchesSidebarGroupRow,
  groupRowHeight,
} from "#web/features/branch-details/detailed-rows.ts";
import { cn } from "#web/lib/utils.ts";

export function GroupRow({
  actions,
  className,
  drop: { mark, ...drag },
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
    <div
      {...drag}
      className="relative pb-px"
      style={{ height: groupRowHeight }}
    >
      <RowMenu actions={actions}>
        <div
          className={cn(
            "group relative flex h-full items-center rounded-control",
            className,
          )}
        >
          <button
            aria-expanded={row.expanded}
            aria-label={`${row.name}, group of ${row.visible.toLocaleString()}`}
            aria-level={row.level}
            aria-posinset={row.position}
            aria-setsize={row.setSize}
            className="flex h-full min-w-0 flex-1 cursor-default items-center gap-1.5 pr-2.5 pl-2 text-left text-control font-semibold text-foreground outline-none select-none"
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
            <IconChevronDown
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none",
                !row.expanded && "-rotate-90",
              )}
            />
            <span className="min-w-0 truncate">{row.name}</span>
            <span className="ml-auto min-w-3 text-right text-meta font-normal text-muted-foreground tabular-nums group-hover:invisible pointer-coarse:invisible">
              {row.visible.toLocaleString()}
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
      <DropMark mark={mark} />
    </div>
  );
}

export function GroupNameField({
  edit,
  grouping,
}: {
  readonly edit: GroupEdit;
  readonly grouping: Pick<BranchGrouping, "cancel" | "submit">;
}) {
  const [text, setText] = useState(edit.renames ?? "");
  const [rejected, setRejected] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const submit = () => {
    const name = text.trim();
    const valid = BranchGroupName.safeParse(name).success;
    setRejected(!valid);
    if (valid) void grouping.submit(name);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1 px-1.5 py-1">
      <Input
        aria-invalid={rejected}
        aria-label={
          edit.renames === undefined ? "Group name" : `Rename ${edit.renames}`
        }
        autoComplete="off"
        className="h-7 text-body sm:h-7"
        maxLength={80}
        onBlur={grouping.cancel}
        onChange={(event) => {
          setText(event.target.value);
          setRejected(false);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          if (event.key === "Enter") submit();
          else grouping.cancel();
        }}
        placeholder="Group name"
        ref={input}
        value={text}
      />
      {rejected ? (
        <p className="px-1 text-meta leading-4 text-destructive" role="alert">
          Enter a name.
        </p>
      ) : null}
    </div>
  );
}

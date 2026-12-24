import { IconMinus, IconPlus, IconTrash } from "@tabler/icons-react";
import type { MouseEvent } from "react";
import type { ChangeSection } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { LfsLock } from "#contracts/repository-lfs/repository-lfs.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  type FileRowContext,
  RowLead,
} from "#web/features/file-diff/file-list-section.tsx";
import {
  FileRowName,
  LineCounts,
} from "#web/features/file-diff/file-row-name.tsx";
import { LockMark } from "#web/features/large-files/large-files.tsx";
import {
  type SectionAction,
  sectionActions,
} from "#web/features/working-changes/components/hunk-actions.tsx";
import type { ChangeRow } from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import { cn } from "#web/lib/utils.ts";

export const changeSectionLabels: Record<ChangeSection, string> = {
  unstaged: "Unstaged",
  staged: "Staged",
};

export function ChangeFileRow({
  row,
  section,
  context: { collapsed, toggle, tabIndex },
  tree,
  paths,
  lock,
  pressed,
  current,
  disabled,
  discardDisabled,
  onAct,
  onClick,
  onContextMenu,
  onFocus,
}: {
  readonly row: ChangeRow;
  readonly section: ChangeSection;
  readonly context: Pick<
    FileRowContext<NonNullable<ChangeRow["file"]>>,
    "collapsed" | "toggle" | "tabIndex"
  >;
  readonly tree: boolean;
  readonly paths: readonly string[];
  readonly lock: LfsLock | undefined;
  readonly pressed: boolean;
  readonly current: boolean;
  readonly disabled: boolean;
  readonly discardDisabled: boolean;
  readonly onAct: (action: SectionAction) => void;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onContextMenu: () => void;
  readonly onFocus: () => void;
}) {
  const { file } = row;
  const label = changeSectionLabels[section];
  const { action, label: actionLabel } = sectionActions[section];
  const previousPath = file?.previousPath ?? null;
  const several = paths.length > 1;
  const target =
    file === undefined
      ? `folder ${row.key}`
      : several
        ? `${paths.length} selected files`
        : row.key;
  const ActionIcon = action === "stage" ? IconPlus : IconMinus;
  const actions = (
    <>
      <Button
        variant="ghost"
        size={several ? "xs" : "icon-xs"}
        aria-label={`Discard ${file && !several ? `${label.toLowerCase()} ` : ""}${target}`}
        disabled={discardDisabled}
        onClick={() => onAct("discard")}
        tabIndex={-1}
      >
        <IconTrash />
        {several ? paths.length : null}
      </Button>
      <Button
        variant="ghost"
        size={several ? "xs" : "icon-xs"}
        aria-label={`${actionLabel} ${target}`}
        disabled={disabled}
        onClick={() => onAct(action)}
        tabIndex={-1}
      >
        <ActionIcon />
        {several ? paths.length : null}
      </Button>
    </>
  );
  return (
    <>
      <button
        type="button"
        data-file-row={row.key}
        tabIndex={tabIndex}
        id={rowId(section, row.key)}
        className="flex h-full min-w-0 flex-1 items-center gap-2 text-left outline-none"
        aria-label={`${file ? label : "Folder"} ${row.key}${previousPath ? ` renamed from ${previousPath}` : ""}`}
        aria-expanded={file ? undefined : !collapsed.has(row.key)}
        aria-pressed={pressed}
        aria-current={current ? "true" : undefined}
        aria-describedby={
          file !== undefined && file.status !== "U"
            ? statusId(section, row.key)
            : undefined
        }
        onContextMenu={onContextMenu}
        onFocus={onFocus}
        onClick={onClick}
      >
        <RowLead
          row={row}
          collapsed={collapsed}
          onToggle={file ? undefined : () => toggle(row.key)}
        />
        <FileRowName
          row={row}
          tree={tree}
          statusId={statusId(section, row.key)}
        />
      </button>
      <span className="relative flex shrink-0 items-center justify-end">
        {file === undefined ? null : (
          <span className="transition-opacity group-has-[:focus-visible]:opacity-0 group-hover:opacity-0">
            {lock === undefined ? (
              <LineCounts lines={file.lines} />
            ) : (
              <LockMark lock={lock} />
            )}
          </span>
        )}
        <span
          className={cn(
            "items-center",
            file === undefined
              ? "hidden group-has-[:focus-visible]:flex group-hover:flex"
              : "absolute right-0 flex opacity-0 group-has-[:focus-visible]:opacity-100 group-hover:opacity-100",
          )}
        >
          {actions}
        </span>
      </span>
    </>
  );
}

export function headerId(section: ChangeSection) {
  return `change-section-${section}`;
}

function rowId(section: ChangeSection, path: string) {
  return `change-row-${section}-${encodeURIComponent(path)}`;
}

function statusId(section: ChangeSection, path: string) {
  return `change-status-${section}-${encodeURIComponent(path)}`;
}

export function focusAfterFiles(
  section: ChangeSection,
  order: readonly string[],
  paths: readonly string[],
  from: string,
) {
  const acted = new Set([...paths, from]);
  const stays = (path: string) => !acted.has(path);
  const index = Math.max(order.indexOf(from), 0);
  const next = order.slice(index).find(stays);
  const previous = order.slice(0, index).findLast(stays);
  return [
    rowId(section, from),
    ...(next === undefined ? [] : [rowId(section, next)]),
    ...(previous === undefined ? [] : [rowId(section, previous)]),
    headerId(section),
  ];
}

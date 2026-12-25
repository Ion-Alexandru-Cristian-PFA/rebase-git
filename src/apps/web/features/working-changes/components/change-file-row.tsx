import {
  IconArrowBackUp,
  IconMinus,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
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
  DiscardButton,
  type SectionAction,
  sectionActions,
} from "#web/features/working-changes/components/hunk-actions.tsx";
import type { ChangeRow } from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import { cn } from "#web/lib/utils.ts";

export const changeSectionLabels: Record<ChangeSection, string> = {
  unstaged: "Unstaged",
  staged: "Staged",
};

function takePaneFocus(row: HTMLButtonElement | null) {
  const pane = row?.parentElement?.closest('section[tabindex="-1"]');
  if (pane && pane === document.activeElement)
    row?.focus({ preventScroll: true });
}

export function ChangeFileRow({
  row,
  section,
  context: { collapsed, toggle, tabIndex },
  tree,
  paths,
  lock,
  pressed,
  aside,
  several,
  current,
  disabled,
  discardDisabled,
  discardHidden,
  restore,
  onAct,
  onClick,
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
  readonly aside: boolean;
  readonly several: boolean;
  readonly current: boolean;
  readonly disabled: boolean;
  readonly discardDisabled: boolean;
  readonly discardHidden: boolean;
  readonly restore: (() => void) | undefined;
  readonly onAct: (action: SectionAction) => void;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly onFocus: () => void;
}) {
  const { file } = row;
  const label = changeSectionLabels[section];
  const { action, label: actionLabel } = sectionActions[section];
  const previousPath = file?.previousPath ?? null;
  const target = file === undefined ? `folder ${row.key}` : row.key;
  const ActionIcon = action === "stage" ? IconPlus : IconMinus;
  const hidesScope = file === undefined && paths.length > 1;
  const discard =
    discardHidden || hidesScope ? null : (
      <DiscardButton
        size="icon-xs"
        aria-label={`Discard ${file ? `${label.toLowerCase()} ` : ""}${target}`}
        disabled={discardDisabled}
        onDiscard={() => onAct("discard")}
        tabIndex={-1}
      >
        <IconTrash />
      </DiscardButton>
    );
  const act = (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`${actionLabel} ${target}`}
      disabled={disabled}
      className={
        action === "stage"
          ? "text-[color-mix(in_srgb,var(--primary)_60%,var(--foreground))]"
          : undefined
      }
      onClick={() => onAct(action)}
      tabIndex={-1}
    >
      <ActionIcon className="size-4" strokeWidth={2.5} />
    </Button>
  );
  const firstLine =
    !tree && (previousPath !== null || row.key.includes("/"))
      ? "mt-[3px] self-start"
      : undefined;
  const counts =
    file === undefined ? null : lock === undefined ? (
      <LineCounts
        className={cn(
          "h-4 min-w-0 shrink-0",
          firstLine,
          !several && "group-hover:hidden",
          !several && !aside && "group-has-[:focus-visible]:hidden",
        )}
        lines={file.lines}
      />
    ) : (
      <span className={cn("flex min-w-14 justify-end", firstLine)}>
        <LockMark lock={lock} />
      </span>
    );
  return (
    <>
      <button
        type="button"
        ref={current ? takePaneFocus : undefined}
        data-file-row={row.key}
        tabIndex={tabIndex}
        id={rowId(section, row.key)}
        className="flex h-full min-w-0 flex-auto items-center gap-2 text-left outline-none after:absolute after:inset-0"
        aria-label={`${file ? label : "Folder"} ${row.key}${previousPath ? ` renamed from ${previousPath}` : ""}`}
        aria-expanded={file ? undefined : !collapsed.has(row.key)}
        aria-pressed={pressed}
        aria-current={current ? "true" : undefined}
        aria-describedby={
          file !== undefined && file.status !== "U"
            ? statusId(section, row.key)
            : undefined
        }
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
      {several ? null : (
        <span
          className={cn(
            "z-1 -mr-1 -ml-1 shrink-0 group-hover:flex",
            file === undefined
              ? "hidden"
              : "absolute right-1 flex opacity-0 group-hover:static group-hover:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:opacity-100",
            !aside &&
              (file === undefined
                ? "group-has-[:focus-visible]:flex"
                : "group-has-[:focus-visible]:static group-has-[:focus-visible]:opacity-100"),
          )}
        >
          {restore === undefined ? null : (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Restore conflict in ${row.key}`}
              disabled={disabled}
              onClick={restore}
              tabIndex={-1}
            >
              <IconArrowBackUp />
            </Button>
          )}
          {discard}
          {act}
        </span>
      )}
      {counts}
    </>
  );
}

export function headerId(section: ChangeSection) {
  return `change-section-${section}`;
}

export function rowId(section: ChangeSection, path: string) {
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

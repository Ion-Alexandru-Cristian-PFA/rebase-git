import {
  IconChevronDown,
  IconCloud,
  IconCloudOff,
  IconCloudUp,
  IconEye,
  IconEyePlus,
  IconFolder,
  IconFolderOpen,
  IconGitBranch,
  IconGitBranchDeleted,
  IconPlus,
  IconStack2,
  IconTag,
} from "@tabler/icons-react";
import { type JSX, useRef } from "react";
import type { PullRequest } from "#contracts/pull-requests/pull-requests.contract.ts";
import type { BranchUpstream } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import { MiddleCutName } from "#web/components/ui/middle-cut-name.tsx";
import {
  type BranchCardHandle,
  BranchCardTrigger,
  branchCardTriggerId,
} from "#web/features/branches-sidebar/branch-card.tsx";
import type { BranchesSidebarFolderRow } from "#web/features/branches-sidebar/branch-tree.ts";
import {
  type BranchesSidebarRefRow,
  type BranchesSidebarSectionRow,
  rowIndent,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import type { RefSelectionMode } from "#web/features/branches-sidebar/row-selection.ts";
import {
  describePullRequest,
  PullRequestLink,
} from "#web/features/pull-requests/pull-requests.tsx";
import type { RefAction } from "#web/features/refs/ref-actions.ts";
import { upstreamLabel } from "#web/features/refs/repository-refs.ts";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";
import { compactCount } from "#web/lib/compact-count.ts";

export function rowElementId(rowId: string): string {
  return `branches-row-${rowId}`;
}

const sectionLooks = {
  local: {
    Icon: IconGitBranch,
    className: "text-primary",
  },
  settled: {
    Icon: IconGitBranchDeleted,
    className: "text-muted-foreground",
  },
  remote: { Icon: IconCloud, className: "text-info" },
  tags: { Icon: IconTag, className: "text-warning" },
  stashes: {
    Icon: IconStack2,
    className: "text-special",
  },
} as const;

export function SectionRow({
  actions,
  active,
  onActivate,
  onToggle,
  row,
}: {
  readonly actions: () => readonly Action[];
  readonly active: boolean;
  readonly onActivate: () => void;
  readonly onToggle: () => void;
  readonly row: BranchesSidebarSectionRow | BranchesSidebarFolderRow;
}) {
  const folder = row.kind === "folder";
  const look = folder ? undefined : sectionLooks[row.scope];
  const Icon = look?.Icon ?? (row.expanded ? IconFolderOpen : IconFolder);
  const item = (
    <button
      aria-expanded={row.expanded}
      aria-label={
        folder
          ? row.path
          : `${row.title} (${row.count}${row.truncated ? "+" : ""})`
      }
      aria-level={row.level}
      aria-posinset={row.position}
      aria-setsize={row.setSize}
      className={`flex h-full min-w-0 flex-1 cursor-default items-center text-left outline-none select-none ${folder ? "gap-1.5" : "gap-1.5 px-1.5"}`}
      id={rowElementId(row.id)}
      onClick={() => {
        onActivate();
        onToggle();
      }}
      onContextMenu={onActivate}
      role="treeitem"
      style={folder ? { paddingLeft: rowIndent(row.level - 1) } : undefined}
      tabIndex={-1}
      type="button"
    >
      {folder ? (
        <>
          <IconChevronDown
            aria-hidden="true"
            className={`size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none ${row.expanded ? "" : "-rotate-90"}`}
          />
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{row.label}/</span>
        </>
      ) : (
        <>
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {row.title} ({row.count}
            {row.truncated ? "+" : ""})
          </span>
          <span
            aria-hidden="true"
            className="h-px min-w-3 flex-1 bg-current opacity-40"
          />
          <IconChevronDown
            aria-hidden="true"
            className={`size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none ${row.expanded ? "rotate-180" : ""}`}
          />
        </>
      )}
    </button>
  );
  const create =
    !folder && row.scope === "local"
      ? actions().find(({ id }) => id === "newBranch")
      : undefined;
  return (
    <RowMenu actions={actions}>
      <div
        className={`flex h-8 w-full items-center rounded-control text-body ${folder ? "text-sidebar-foreground hover:text-sidebar-accent-foreground" : `hover:bg-sidebar-accent/50 ${look?.className ?? ""}`} ${active ? "bg-sidebar-accent/75" : ""}`}
      >
        {item}
        {create === undefined ? null : (
          <button
            aria-label="New branch"
            className="grid size-6 shrink-0 place-items-center rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-1 focus-visible:ring-sidebar-ring disabled:opacity-40"
            disabled={!create.enabled}
            onClick={create.run}
            tabIndex={-1}
            type="button"
          >
            <IconPlus aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </div>
    </RowMenu>
  );
}

function RowMenu({
  actions,
  children,
}: {
  readonly actions: () => readonly Action[];
  readonly children: JSX.Element;
}) {
  const acted = useRef(false);
  return (
    <ContextMenu
      onOpenChange={(open, details) => {
        if (!open) return;
        if (actions().length === 0) details.cancel();
        acted.current = false;
      }}
    >
      <ContextMenuTrigger render={children} />
      <ContextMenuContent
        className="w-max min-w-64 max-w-md"
        finalFocus={() => !acted.current}
      >
        <ActionMenuItems
          actions={actions}
          onRun={(action) => {
            acted.current = action.takesFocus ?? action.group !== undefined;
          }}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function RefRow({
  actions,
  active,
  card,
  selected,
  onActivate,
  onToggleHistory,
  pullRequests,
  removableFromHistory,
  row,
  selectedInHistory,
}: {
  readonly actions: () => readonly RefAction[];
  readonly active: boolean;
  readonly card: BranchCardHandle | undefined;
  readonly selected: boolean;
  readonly onActivate: (mode: RefSelectionMode) => void;
  readonly onToggleHistory: () => void;
  readonly pullRequests: readonly PullRequest[];
  readonly row: BranchesSidebarRefRow;
  readonly removableFromHistory: boolean;
  readonly selectedInHistory: boolean;
}) {
  const follows = otherUpstream(row);
  return (
    <RowMenu actions={actions}>
      {withCard(
        card,
        row,
        <div
          className={`group relative flex h-8 w-full cursor-default items-center rounded-control text-body outline-none select-none hover:bg-sidebar-accent/75 hover:text-sidebar-accent-foreground ${row.current ? "font-medium text-sidebar-accent-foreground" : "text-sidebar-foreground"} ${active || selected ? "bg-sidebar-accent" : ""}`}
        >
          <button
            aria-level={row.level}
            aria-posinset={row.position}
            aria-setsize={row.setSize}
            aria-label={refRowLabel(row, pullRequests)}
            aria-current={row.current ? "true" : undefined}
            aria-selected={active || selected}
            className="relative flex h-full min-w-0 flex-1 items-center gap-2 rounded-control pr-1.5 text-left outline-none"
            style={{ paddingLeft: rowIndent(row.level) }}
            id={rowElementId(row.id)}
            onClick={(event) => {
              onActivate(
                event.shiftKey
                  ? "range"
                  : event.ctrlKey || event.metaKey
                    ? "toggle"
                    : "replace",
              );
            }}
            onContextMenu={() => onActivate("keep")}
            role="treeitem"
            tabIndex={-1}
            type="button"
          >
            {row.current ? <CurrentDot level={row.level} /> : null}
            <MiddleCutName name={row.label} />
            {follows === undefined ? null : (
              <span className="min-w-0 shrink-[100] truncate text-meta font-normal text-muted-foreground">
                {follows}
              </span>
            )}
            <RowMarks row={row} />
          </button>
          <PullRequestLink pullRequests={pullRequests} />
          <HistorySelectionButton
            active={active}
            onToggle={onToggleHistory}
            removable={removableFromHistory}
            row={row}
            selected={selectedInHistory}
          />
        </div>,
      )}
    </RowMenu>
  );
}

function CurrentDot({ level }: { readonly level: number }) {
  return (
    <span
      aria-hidden="true"
      className="absolute size-1.5 rounded-full bg-primary"
      style={{ left: rowIndent(level) - 16 }}
    />
  );
}

export function DetachedRow({ label }: { readonly label: string }) {
  return (
    <div
      className="relative flex h-8 items-center text-body font-medium text-sidebar-accent-foreground"
      style={{ paddingLeft: rowIndent(2) }}
    >
      <CurrentDot level={2} />
      <span className="truncate">{label}</span>
    </div>
  );
}

function withCard(
  card: BranchCardHandle | undefined,
  ref: BranchesSidebarRefRow,
  row: JSX.Element,
): JSX.Element {
  return card === undefined ? (
    row
  ) : (
    <BranchCardTrigger
      handle={card}
      id={branchCardTriggerId(ref.id)}
      payload={{ row: ref }}
      render={row}
    />
  );
}

function HistorySelectionButton({
  active,
  onToggle,
  removable,
  row,
  selected,
}: {
  readonly active: boolean;
  readonly onToggle: () => void;
  readonly removable: boolean;
  readonly row: BranchesSidebarRefRow;
  readonly selected: boolean;
}) {
  if (selected && !removable)
    return (
      <span
        aria-label={`${row.name} is shown in history`}
        className="grid size-6 shrink-0 place-items-center text-muted-foreground/50"
        role="img"
      >
        <IconEye aria-hidden="true" className="size-3.5" />
      </span>
    );
  const Icon = selected ? IconEye : IconEyePlus;
  return (
    <button
      aria-label={`${selected ? "Remove" : "Add"} ${row.name} ${selected ? "from" : "to"} history`}
      className={`grid h-6 shrink-0 place-items-center overflow-hidden rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-1 focus-visible:ring-sidebar-ring ${selected ? "w-6" : `w-0 group-hover:w-6 group-focus-within:w-6 ${active ? "group-focus/tree:w-6" : ""}`}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      tabIndex={-1}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5" />
    </button>
  );
}

function refRowLabel(
  row: BranchesSidebarRefRow,
  pullRequests: readonly PullRequest[],
): string {
  const [newest] = pullRequests;
  const follows = otherUpstream(row);
  return [
    row.name,
    ...(row.current ? ["current branch"] : []),
    ...(row.checkout?.kind === "worktree" ? ["linked worktree"] : []),
    ...(row.upstream?.gone ? ["remote branch deleted"] : []),
    ...(row.unpushed ? ["never pushed"] : []),
    ...(follows === undefined ? [] : [`follows ${follows}`]),
    ...(newest === undefined ? [] : [describePullRequest(newest)]),
    ...(pullRequests.length > 1 ? [`${pullRequests.length - 1} more`] : []),
  ].join(", ");
}

function otherUpstream({ name, upstream }: BranchesSidebarRefRow) {
  if (upstream === undefined || upstream.gone) return undefined;
  const label = upstreamLabel(upstream);
  return label.slice(label.indexOf("/") + 1) === name ? undefined : label;
}

function RowMarks({ row }: { readonly row: BranchesSidebarRefRow }) {
  const elsewhere = row.checkout !== undefined && !row.current;
  const Remote = row.upstream?.gone
    ? IconCloudOff
    : row.unpushed
      ? IconCloudUp
      : undefined;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5 text-meta font-normal text-muted-foreground">
      {elsewhere ? (
        <span className="flex items-center gap-1">
          <IconFolder aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="hidden max-w-24 truncate @min-[16rem]:inline">
            {worktreeName(row.checkout.path)}
          </span>
        </span>
      ) : null}
      {Remote === undefined ? null : (
        <Remote aria-hidden="true" className="size-3.5 shrink-0" />
      )}
      {row.upstream === undefined ? null : (
        <SyncCounts upstream={row.upstream} />
      )}
    </span>
  );
}

function SyncCounts({
  upstream: { ahead = 0, behind = 0, gone },
}: {
  readonly upstream: BranchUpstream;
}) {
  if (gone || (ahead === 0 && behind === 0)) return null;
  return (
    <span className="flex items-center gap-1 tabular-nums">
      {ahead > 0 ? (
        <span
          aria-label={`${ahead} commits to push`}
          className="text-success"
          role="img"
        >
          {compactCount(ahead)}↑
        </span>
      ) : null}
      {behind > 0 ? (
        <span
          aria-label={`${behind} commits to pull`}
          className="text-destructive"
          role="img"
        >
          {compactCount(behind)}↓
        </span>
      ) : null}
    </span>
  );
}

import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconCloud,
  IconCloudOff,
  IconCloudUp,
  IconEye,
  IconEyePlus,
  IconFolder,
  IconGitBranch,
  IconGitBranchDeleted,
  IconPlus,
  IconStack2,
  IconTag,
} from "@tabler/icons-react";
import type { JSX } from "react";
import type { PullRequest } from "#contracts/pull-requests/pull-requests.contract.ts";
import type { BranchUpstream } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { MiddleCutName } from "#web/components/ui/middle-cut-name.tsx";
import { RowMenu } from "#web/components/ui/row-menu.tsx";
import { SectionTitle } from "#web/components/ui/section-title.tsx";
import { FamilyRowBody } from "#web/features/branch-families/family-rows.tsx";
import {
  type BranchCardHandle,
  BranchCardTrigger,
  branchCardTriggerId,
} from "#web/features/branches-sidebar/branch-card.tsx";
import type { BranchesSidebarFolderRow } from "#web/features/branches-sidebar/branch-tree.ts";
import {
  type BranchesSidebarRefRow,
  type BranchesSidebarSectionRow,
  expansionOf,
  rowIndent,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import type { RefSelectionMode } from "#web/features/branches-sidebar/row-selection.ts";
import {
  describePullRequest,
  PullRequestLink,
} from "#web/features/pull-requests/pull-requests.tsx";
import { upstreamLabel } from "#web/features/refs/repository-refs.ts";
import { compactCount } from "#web/lib/compact-count.ts";

export function rowElementId(rowId: string): string {
  return `branches-row-${rowId}`;
}

export const asideRow =
  "group-focus-within/branches:ring-1 group-focus-within/branches:ring-sidebar-ring group-focus-within/branches:ring-inset";
export const focusedRow =
  "hover:bg-sidebar-accent/75 group-focus-within/branches:bg-sidebar-accent data-popup-open:bg-sidebar-accent";

const sectionLooks = {
  local: { Icon: IconGitBranch },
  settled: { Icon: IconGitBranchDeleted },
  remote: { Icon: IconCloud },
  tags: { Icon: IconTag },
  stashes: { Icon: IconStack2 },
} as const;

export function SectionRow({
  actions,
  active,
  aside,
  onActivate,
  onToggle,
  row,
}: {
  readonly actions: () => readonly Action[];
  readonly active: boolean;
  readonly aside: boolean;
  readonly onActivate: () => void;
  readonly onToggle: () => void;
  readonly row: BranchesSidebarSectionRow | BranchesSidebarFolderRow;
}) {
  const folder = row.kind === "folder";
  const look = folder ? undefined : sectionLooks[row.scope];
  const Icon = look?.Icon;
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
          <span className="min-w-0 truncate">{row.label}/</span>
        </>
      ) : (
        <>
          {Icon === undefined ? null : (
            <Icon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          )}
          <SectionTitle
            empty={row.count === 0}
            title={row.title}
            count={
              row.count === 0 || row.expanded
                ? undefined
                : `${row.count.toLocaleString()}${row.truncated ? "+" : ""}`
            }
          />
          {row.count === 0 ? null : (
            <IconChevronDown
              aria-hidden="true"
              className={`size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none ${row.expanded ? (active ? "" : "[@media(hover:hover)]:not-group-hover/section:not-group-focus-visible/section:opacity-0") : "-rotate-90"}`}
            />
          )}
        </>
      )}
    </button>
  );
  const create =
    !folder && row.scope === "local"
      ? actions().find(({ id, enabled }) => id === "newBranch" && enabled)
      : undefined;
  return (
    <RowMenu actions={actions}>
      <div
        className={`group/section flex h-7 w-full items-center rounded-control text-body ${folder ? "text-sidebar-foreground hover:text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-sidebar-accent/50"} ${active ? (aside ? asideRow : focusedRow) : ""}`}
      >
        {item}
        {create === undefined ? null : (
          <button
            aria-label="New branch"
            className="grid size-6 shrink-0 place-items-center rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-1 focus-visible:ring-sidebar-ring"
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

export function RefRow({
  actions,
  active,
  aside,
  card,
  changes = 0,
  onToggleChildren,
  selected,
  several,
  onActivate,
  onToggleHistory,
  pullRequests,
  removableFromHistory,
  row,
  selectedInHistory,
}: {
  readonly actions: () => readonly Action[];
  readonly active: boolean;
  readonly aside: boolean;
  readonly card: BranchCardHandle | undefined;
  readonly changes?: number | undefined;
  readonly onToggleChildren?: () => void;
  readonly selected: boolean;
  readonly several: boolean;
  readonly onActivate: (mode: RefSelectionMode) => void;
  readonly onToggleHistory: () => void;
  readonly pullRequests: readonly PullRequest[];
  readonly row: BranchesSidebarRefRow;
  readonly removableFromHistory: boolean;
  readonly selectedInHistory: boolean;
}) {
  const follows = otherUpstream(row);
  const { family } = row;
  const history = (
    <HistorySelectionButton
      active={active}
      onToggle={onToggleHistory}
      removable={removableFromHistory}
      row={row}
      selected={selectedInHistory}
    />
  );
  return (
    <RowMenu actions={actions}>
      {withCard(
        card,
        row,
        <div
          className={`group relative flex w-full cursor-default items-center rounded-control ${family === undefined ? "h-7" : "h-full"} text-body outline-none text-sidebar-accent-foreground select-none ${row.current ? "font-semibold" : ""} ${several && selected ? "bg-sidebar-accent" : selected || (active && !aside) ? focusedRow : "hover:bg-sidebar-accent/75"} ${active && (several || aside) ? asideRow : ""}`}
        >
          <button
            aria-level={row.level}
            aria-posinset={row.position}
            aria-setsize={row.setSize}
            aria-label={refRowLabel(row, pullRequests)}
            aria-current={row.current ? "true" : undefined}
            aria-expanded={expansionOf(row)}
            aria-selected={selected || (active && !aside)}
            className={
              family === undefined
                ? "relative flex h-full min-w-0 flex-1 items-center gap-2 rounded-control pr-1.5 text-left outline-none"
                : "absolute inset-0 rounded-control outline-none"
            }
            style={
              family === undefined
                ? { paddingLeft: rowIndent(row.level) }
                : undefined
            }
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
            {family === undefined ? (
              <>
                {row.current ? <CurrentDot level={row.level} /> : null}
                <MiddleCutName name={row.label} />
                {follows === undefined ? null : (
                  <span className="min-w-0 shrink-[100] truncate text-meta font-normal text-muted-foreground">
                    {follows}
                  </span>
                )}
                <span className="ml-auto flex shrink-0 items-center gap-1.5 text-meta font-normal text-muted-foreground">
                  <WorktreeMark row={row} />
                  <RemoteMarks row={row} />
                </span>
              </>
            ) : null}
          </button>
          {family === undefined ? (
            <>
              <PullRequestLink pullRequests={pullRequests} />
              {history}
            </>
          ) : (
            <FamilyRowBody
              changes={changes}
              family={family}
              history={history}
              marks={<RemoteMarks row={row} />}
              onToggle={onToggleChildren}
              pullRequests={pullRequests}
              row={row}
              worktree={<WorktreeMark row={row} />}
            />
          )}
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
      className="relative flex h-7 items-center text-body font-medium text-sidebar-accent-foreground"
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
        aria-label={`${row.name} is shown in graph`}
        className="h-6 w-0 shrink-0"
        role="img"
      />
    );
  const Icon = selected ? IconEye : IconEyePlus;
  return (
    <button
      aria-label={`${selected ? "Hide" : "Show"} ${row.name} ${selected ? "from" : "in"} graph`}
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

function WorktreeMark({ row }: { readonly row: BranchesSidebarRefRow }) {
  return row.checkout === undefined || row.current ? null : (
    <IconFolder aria-hidden="true" className="size-3.5 shrink-0" />
  );
}

function RemoteMarks({ row }: { readonly row: BranchesSidebarRefRow }) {
  const Remote = row.upstream?.gone
    ? IconCloudOff
    : row.unpushed
      ? IconCloudUp
      : undefined;
  return (
    <>
      {Remote === undefined ? null : (
        <Remote aria-hidden="true" className="size-3.5 shrink-0" />
      )}
      {row.upstream === undefined || row.current ? null : (
        <SyncCounts upstream={row.upstream} />
      )}
    </>
  );
}

function SyncCounts({
  upstream: { ahead = 0, behind = 0, gone },
}: {
  readonly upstream: BranchUpstream;
}) {
  if (gone || (ahead === 0 && behind === 0)) return null;
  return (
    <span className="flex items-center gap-1.5 tabular-nums">
      {behind > 0 ? (
        <span
          aria-label={`${behind} commits to pull`}
          className="flex items-center"
          role="img"
        >
          <IconArrowDown aria-hidden="true" className="size-3" />
          {compactCount(behind)}
        </span>
      ) : null}
      {ahead > 0 ? (
        <span
          aria-label={`${ahead} commits to push`}
          className="flex items-center"
          role="img"
        >
          <IconArrowUp aria-hidden="true" className="size-3" />
          {compactCount(ahead)}
        </span>
      ) : null}
    </span>
  );
}

import {
  IconCircleX,
  IconClock,
  IconFolder,
  IconPencil,
} from "@tabler/icons-react";
import type { ComponentProps, ReactNode } from "react";
import type { PullRequest } from "#contracts/pull-requests/pull-requests.contract.ts";
import type { BranchUpstream } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  detailedRowHeight,
  type RowDetails,
} from "#web/features/branch-details/detailed-rows.ts";
import {
  PullRequestLink,
  visibleChecks,
} from "#web/features/pull-requests/pull-requests.tsx";
import { SyncCounts } from "#web/features/refs/sync-counts.tsx";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";
import { compactCount } from "#web/lib/compact-count.ts";
import { cn } from "#web/lib/utils.ts";

export type DropTarget = Pick<
  ComponentProps<"div">,
  | "draggable"
  | "onDragStart"
  | "onDragEnter"
  | "onDragOver"
  | "onDrop"
  | "onDragEnd"
> & { readonly over: boolean };

export const dropRing = "ring-1 ring-primary ring-inset";

interface DetailedBranch {
  readonly name: string;
  readonly current: boolean;
  readonly upstream?: BranchUpstream;
  readonly checkout?: {
    readonly kind: "repository" | "worktree";
    readonly path: string;
  };
}

export function DetailedRowFrame({
  children,
  details,
  drop: { over, ...drag },
  row,
}: {
  readonly children: ReactNode;
  readonly details: RowDetails;
  readonly drop: DropTarget;
  readonly row: DetailedBranch;
}) {
  const grouped = details.group !== undefined;
  return (
    <div
      {...drag}
      className={cn(
        "relative",
        grouped && "pl-5",
        grouped && details.last ? "pb-[7px]" : "pb-px",
      )}
      style={{ height: detailedRowHeight(details) }}
    >
      {grouped ? (
        <GroupLine last={details.last} oneLine={isOneLine(row)} />
      ) : null}
      <div className={cn("h-full rounded-control", over && dropRing)}>
        {children}
      </div>
    </div>
  );
}

function GroupLine({
  last,
  oneLine,
}: {
  readonly last: boolean;
  readonly oneLine: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 left-3.5 w-2 opacity-25"
    >
      {last ? null : (
        <span className="absolute inset-y-0 left-0 border-l border-current" />
      )}
      <span
        className={cn(
          "absolute top-0 left-0 w-full rounded-bl-control border-b border-l border-current",
          oneLine ? "h-[27px]" : "h-[18px]",
        )}
      />
    </span>
  );
}

export function DetailedRowBody({
  changes,
  history,
  pullRequests,
  row,
}: {
  readonly changes: number;
  readonly history: ReactNode;
  readonly pullRequests: readonly PullRequest[];
  readonly row: DetailedBranch;
}) {
  const at = row.name.lastIndexOf("/");
  const prefix = row.name.slice(0, Math.max(at, 0));
  const folder = checkoutFolder(row);
  const oneLine = isOneLine(row);
  const counts =
    row.upstream === undefined ? null : <SyncCounts upstream={row.upstream} />;
  return (
    <span className="pointer-events-none relative flex h-full min-w-0 flex-1 flex-col justify-center gap-0.5 px-2.5 font-normal [&_button]:pointer-events-auto">
      <span className="flex h-6 items-center">
        <span className="mr-2 min-w-0 truncate text-control font-medium">
          {row.name.slice(at + 1)}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2 text-meta text-muted-foreground tabular-nums">
          {row.current ? <span className="text-primary">Current</span> : null}
          {changes > 0 ? (
            <Mark
              className="font-medium text-warning"
              Icon={IconPencil}
              label={changesLabel(changes)}
            >
              {compactCount(changes)}
            </Mark>
          ) : null}
          {oneLine ? counts : null}
          <ChecksMark pullRequest={pullRequests[0]} />
          {pullRequests.length === 0 ? null : (
            <span className="-mr-1.5 flex">
              <PullRequestLink pullRequests={pullRequests} />
            </span>
          )}
        </span>
        {history}
      </span>
      {oneLine ? null : (
        <span className="flex h-4 min-w-0 items-center gap-2 text-meta whitespace-nowrap text-muted-foreground tabular-nums">
          {prefix === "" ? null : (
            <span className="max-w-1/2 shrink-0 truncate">{prefix}</span>
          )}
          {folder === undefined ? null : (
            <span className="flex min-w-3.5 items-center gap-1 overflow-hidden">
              <IconFolder aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{folder}</span>
            </span>
          )}
          <span className="ml-auto shrink-0">{counts}</span>
        </span>
      )}
    </span>
  );
}

function isOneLine(row: DetailedBranch) {
  return !row.name.includes("/") && checkoutFolder(row) === undefined;
}

function checkoutFolder({ checkout, current }: DetailedBranch) {
  return checkout === undefined || (current && checkout.kind === "repository")
    ? undefined
    : worktreeName(checkout.path);
}

function changesLabel(changes: number) {
  return `${changes.toLocaleString()} uncommitted ${changes === 1 ? "change" : "changes"}`;
}

function ChecksMark({
  pullRequest,
}: {
  readonly pullRequest: PullRequest | undefined;
}) {
  const checks = pullRequest && visibleChecks(pullRequest);
  if (checks === "Failing")
    return (
      <Mark
        className="text-destructive"
        Icon={IconCircleX}
        label="Checks failing"
      />
    );
  return checks === "Pending" ? (
    <Mark className="text-info" Icon={IconClock} label="Checks running" />
  ) : null;
}

function Mark({
  children,
  className,
  Icon,
  label,
}: {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly Icon: typeof IconFolder;
  readonly label: string;
}) {
  return (
    <span
      aria-label={label}
      className={cn("flex items-center gap-1", className)}
      role="img"
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {children}
    </span>
  );
}

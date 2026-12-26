import {
  IconChevronDown,
  IconCircleCheck,
  IconCircleX,
  IconGitBranch,
  IconPencil,
} from "@tabler/icons-react";
import type { ReactNode } from "react";
import type { PullRequest } from "#contracts/pull-requests/pull-requests.contract.ts";
import { graphLaneColor } from "#web/features/commit-graph/layout/graph-colors.ts";
import { graphBranchColorIndex } from "#web/features/repository-history/commit-lanes.ts";
import { ageLabel, useNow } from "#web/lib/age-label.ts";
import { cn } from "#web/lib/utils.ts";

export function PrefixBadge({ name }: { readonly name: string }) {
  const at = name.indexOf("/");
  const prefix = name.slice(0, Math.max(at, 0));
  const color = at < 0 ? "var(--muted-foreground)" : tintOf(prefix);
  return (
    <span
      aria-hidden="true"
      className="grid size-4 shrink-0 place-items-center rounded-[25%] font-mono text-[8px] leading-none font-bold"
      style={{
        backgroundColor: `color-mix(in oklab, ${color} 18%, transparent)`,
        color,
      }}
    >
      {at < 0 ? (
        <IconGitBranch className="size-3" />
      ) : (
        prefix.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

export function tintOf(name: string) {
  return graphLaneColor(graphBranchColorIndex(name));
}

export function BranchState({
  changes,
  committedAt,
  pullRequest,
  current,
  short,
}: {
  readonly changes: number;
  readonly committedAt: number | undefined;
  readonly pullRequest: PullRequest | undefined;
  readonly current: boolean;
  readonly short: boolean;
}) {
  const now = useNow();
  const checks =
    pullRequest?.state === "Open" || pullRequest?.state === "Draft"
      ? pullRequest.checks
      : undefined;
  if (current) return <span className="text-meta text-primary">Current</span>;
  if (checks === "Failing")
    return (
      <Mark className="text-destructive" label="Checks failing">
        <IconCircleX className="size-3.5" />
        {short ? null : "Failing"}
      </Mark>
    );
  if (changes > 0)
    return (
      <Mark
        className="text-warning"
        label={`${changes.toLocaleString()} ${changes === 1 ? "change" : "changes"}`}
      >
        <IconPencil className="size-3.5" />
        {changes.toLocaleString()}
        {short ? null : changes === 1 ? " change" : " changes"}
      </Mark>
    );
  if (checks === "Passing" && pullRequest?.state === "Open")
    return (
      <Mark className="text-success" label="Checks passing">
        <IconCircleCheck className="size-3.5" />
        {short ? null : "Ready"}
      </Mark>
    );
  return committedAt === undefined ? null : (
    <span className="tabular-nums">{ageLabel(committedAt, now)}</span>
  );
}

function Mark({
  children,
  className,
  label,
}: {
  readonly children: ReactNode;
  readonly className: string;
  readonly label: string;
}) {
  return (
    <span
      aria-label={label}
      className={cn(
        "inline-flex items-center gap-1 text-meta font-medium whitespace-pre tabular-nums",
        className,
      )}
      role="img"
    >
      {children}
    </span>
  );
}

export function Chevron({ expanded }: { readonly expanded: boolean }) {
  return (
    <IconChevronDown
      aria-hidden="true"
      className={cn(
        "size-3.5 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
        !expanded && "-rotate-90",
      )}
    />
  );
}

import { IconGitBranch } from "@tabler/icons-react";
import type { ComponentProps, ReactNode } from "react";
import type { PullRequest } from "#contracts/pull-requests/pull-requests.contract.ts";
import { MiddleCutName } from "#web/components/ui/middle-cut-name.tsx";
import {
  BranchState,
  Chevron,
  PrefixBadge,
} from "#web/features/branch-families/branch-marks.tsx";
import {
  type FamilyPlace,
  familyRowHeight,
} from "#web/features/branch-families/family-tree.ts";
import { PullRequestLink } from "#web/features/pull-requests/pull-requests.tsx";
import { cn } from "#web/lib/utils.ts";

const levelIndent = 20;
const firstLine = 12;

interface FamilyRow {
  readonly name: string;
  readonly current: boolean;
  readonly settled?: string;
}

export type DropTarget = Pick<
  ComponentProps<"div">,
  | "draggable"
  | "onDragStart"
  | "onDragEnter"
  | "onDragOver"
  | "onDrop"
  | "onDragEnd"
> & { readonly over: boolean };

export function FamilyRowFrame({
  children,
  drop: { over, ...drag },
  family,
}: {
  readonly children: ReactNode;
  readonly drop: DropTarget;
  readonly family: FamilyPlace;
}) {
  const { lines, look } = family;
  const rails = lines.map((continues, level) => ({
    continues,
    left: firstLine + level * levelIndent,
    own: level === lines.length - 1,
  }));
  return (
    <div
      {...drag}
      className={cn("relative", look === "card" ? "py-0.5" : "pb-px")}
      style={{
        height: familyRowHeight(family),
        paddingLeft: lines.length * levelIndent,
      }}
    >
      {rails.map(({ continues, left, own }) => (
        <FamilyLine continues={continues} key={left} left={left} own={own} />
      ))}
      <div className={cn("h-full rounded-control", over && dropRing)}>
        {children}
      </div>
    </div>
  );
}

export const dropRing = "ring-1 ring-primary ring-inset";

function FamilyLine({
  continues,
  left,
  own,
}: {
  readonly continues: boolean;
  readonly left: number;
  readonly own: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 w-2 opacity-25"
      style={{ left }}
    >
      {continues ? (
        <span className="absolute inset-y-0 left-0 border-l border-current" />
      ) : null}
      {own ? (
        <span className="absolute top-0 left-0 h-[19px] w-full rounded-bl-control border-b border-l border-current" />
      ) : null}
    </span>
  );
}

export function FamilyRowBody({
  changes,
  family,
  history,
  marks,
  onToggle,
  pullRequests,
  row,
  worktree,
}: {
  readonly changes: number;
  readonly family: FamilyPlace;
  readonly history: ReactNode;
  readonly marks: ReactNode;
  readonly onToggle: (() => void) | undefined;
  readonly pullRequests: readonly PullRequest[];
  readonly row: FamilyRow;
  readonly worktree: ReactNode;
}) {
  const { look } = family;
  const at = row.name.lastIndexOf("/");
  const name = (
    <span className="flex min-w-0 text-control font-medium">
      <MiddleCutName name={row.name.slice(at + 1)} />
    </span>
  );
  const link = <PullRequestLink pullRequests={pullRequests} />;
  const state = (
    <BranchState
      changes={changes}
      committedAt={look === "card" ? family.branch?.committedAt : undefined}
      pullRequest={pullRequests[0]}
      current={row.current}
      short={look === "child" || look === "heading"}
    />
  );
  const facts = (
    <span className="flex h-4 min-w-0 items-center gap-2 text-meta text-muted-foreground tabular-nums">
      {worktree}
      <span className="min-w-0 truncate">
        {commitFacts(family.branch).join(" · ")}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {marks}
      </span>
      {look === "card" ? link : null}
    </span>
  );
  const body = cn(
    "pointer-events-none relative flex h-full min-w-0 flex-1 font-normal *:min-w-0 [&_button]:pointer-events-auto",
    row.settled !== undefined && !row.current && "opacity-60",
  );
  if (look === "card")
    return (
      <span className={cn(body, "flex-col px-2.5 py-2")}>
        <span className="flex h-5 items-center gap-1.5 text-meta text-muted-foreground">
          <PrefixBadge name={row.name} />
          <span className="min-w-0 truncate">
            {row.name.slice(0, Math.max(at, 0))}
          </span>
          <span className="ml-auto flex shrink-0 items-center">
            {state}
            {history}
          </span>
        </span>
        <span className="mt-1 flex h-5 items-center">{name}</span>
        <span className="mt-0.5">{facts}</span>
      </span>
    );
  const line = (
    <span className="flex h-6 min-w-0 flex-1 items-center gap-2 text-control">
      {look === "heading" ? (
        <>
          <ChildrenToggle family={family} onToggle={onToggle} row={row} />
          <IconGitBranch
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        </>
      ) : (
        <PrefixBadge name={row.name} />
      )}
      {name}
      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-meta text-muted-foreground">
        {look === "child" ? null : marks}
        {state}
        {link}
        {look === "heading" ? (
          <span className="min-w-3 text-right tabular-nums">
            {family.children}
          </span>
        ) : null}
        {look === "child" && family.children > 0 ? (
          <ChildrenToggle family={family} onToggle={onToggle} row={row} />
        ) : null}
      </span>
    </span>
  );
  return (
    <span
      className={cn(
        body,
        "flex-col justify-center px-2.5",
        look === "heading" && "pl-1.5",
      )}
    >
      <span className="flex items-center">
        {line}
        {history}
      </span>
      {look === "child" ? facts : null}
    </span>
  );
}

function ChildrenToggle({
  family,
  onToggle,
  row,
}: {
  readonly family: FamilyPlace;
  readonly onToggle: (() => void) | undefined;
  readonly row: FamilyRow;
}) {
  return (
    <button
      aria-label={`${family.expanded ? "Hide" : "Show"} branches of ${row.name}`}
      className="flex h-6 min-w-4 shrink-0 items-center justify-center gap-1 rounded-control text-meta text-muted-foreground tabular-nums outline-none hover:text-foreground"
      onClick={onToggle}
      tabIndex={-1}
      type="button"
    >
      {family.look === "child" ? family.children : null}
      <Chevron expanded={family.expanded} />
    </button>
  );
}

function commitFacts(branch: FamilyPlace["branch"]) {
  const { ahead, behind = 0 } = branch ?? {};
  if (ahead === undefined) return [];
  const own =
    ahead > 0
      ? [`${ahead.toLocaleString()} ${ahead === 1 ? "commit" : "commits"}`]
      : behind === 0
        ? ["No commits yet"]
        : [];
  return behind === 0 ? own : [...own, `${behind.toLocaleString()} behind`];
}

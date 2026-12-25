import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";
import { memo, type ReactNode } from "react";
import type {
  RepositoryCommit,
  RepositoryHistoryRefTarget,
} from "#contracts/repository-history/repository-history.contract.ts";
import { AuthorAvatar } from "#web/features/author-avatars/author-avatar.tsx";
import { CommitMessage } from "#web/features/commit-graph/components/commit-message.tsx";
import {
  graphAuthorCellClassName,
  graphCopiedInsteadClassName,
  graphShaCellClassName,
  graphUncopiedDateClassName,
} from "#web/features/commit-graph/layout/graph-geometry.ts";
import { commitDate } from "#web/lib/age-label.ts";

export type Unsynced = "not pushed" | "not pulled";

export const CommitGraphCommitCells = memo(
  function CommitGraphCommitCells({
    commit,
    labels,
    graph,
    order,
    copied,
    unsynced,
    foldedCommits,
  }: {
    readonly labels: readonly RepositoryHistoryRefTarget[];
    readonly commit: RepositoryCommit;
    readonly graph?: ReactNode;
    readonly order: number;
    readonly copied: boolean;
    readonly unsynced: Unsynced | undefined;
    readonly foldedCommits: number | undefined;
  }) {
    const date = new Date(commit.committer.timestampSeconds * 1_000);
    const formattedDate = dateFormatter.format(date);
    return (
      <>
        <td
          role="gridcell"
          tabIndex={-1}
          aria-label={`${commit.parents.length} parents`}
        >
          {graph}
        </td>
        <td role="gridcell" tabIndex={-1} className="h-full min-w-0">
          <CommitMessage
            key={commit.oid}
            subject={commit.subject}
            labels={labels}
            order={order}
            foldedCommits={foldedCommits}
          />
        </td>
        <td
          role="gridcell"
          tabIndex={-1}
          className={`${graphAuthorCellClassName} z-[4] flex h-full min-w-0 items-center gap-1.5 bg-[var(--graph-row-background)] px-3 @max-[760px]/graph:gap-1 @max-[760px]/graph:pr-1 @max-[760px]/graph:pl-2 text-meta text-muted-foreground`}
          aria-label={`Author ${commit.author.name}`}
        >
          <AuthorAvatar author={commit.author} />
          <span className="truncate">{commit.author.name}</span>
        </td>
        <td
          role="gridcell"
          tabIndex={-1}
          className={`${graphShaCellClassName} z-[4] flex h-full items-center bg-[var(--graph-row-background)] pr-3 text-meta text-muted-foreground`}
          aria-label={`Commit SHA ${commit.oid}`}
        >
          {copied ? (
            <span>✓ Copied</span>
          ) : (
            <span className="font-mono">{shortOid(commit.oid)}</span>
          )}
        </td>
        <td
          role="gridcell"
          tabIndex={-1}
          className="sticky right-0 z-[4] flex h-full min-w-0 items-center whitespace-nowrap bg-[var(--graph-row-background)] pr-3 text-meta text-muted-foreground"
          aria-label={`Commit date ${formattedDate}`}
        >
          {copied ? (
            <span className={graphCopiedInsteadClassName}>✓ Copied</span>
          ) : null}
          <span className="w-4 shrink-0">
            {unsynced === "not pushed" ? (
              <IconArrowUp aria-hidden="true" className="size-3.5" />
            ) : unsynced === "not pulled" ? (
              <IconArrowDown aria-hidden="true" className="size-3.5" />
            ) : null}
          </span>
          <time
            className={`ml-auto truncate tabular-nums @max-[520px]/graph:sr-only ${copied ? graphUncopiedDateClassName : ""}`}
            dateTime={date.toISOString()}
          >
            {commitDate(commit.committer.timestampSeconds)}
          </time>
        </td>
      </>
    );
  },
  (previous, next) =>
    previous.commit === next.commit &&
    previous.labels === next.labels &&
    previous.graph === next.graph &&
    previous.order === next.order &&
    previous.copied === next.copied &&
    previous.unsynced === next.unsynced &&
    previous.foldedCommits === next.foldedCommits,
);

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function shortOid(oid: string) {
  return oid.slice(0, 8);
}

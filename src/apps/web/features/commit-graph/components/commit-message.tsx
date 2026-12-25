import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import {
  HorizontalScrollButton,
  horizontalScrollViewport,
  useHorizontalScroll,
} from "#web/components/ui/horizontal-scroll.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#web/components/ui/popover.tsx";
import { CommitRefLabels } from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import { graphMetadataWidth } from "#web/features/commit-graph/layout/graph-geometry.ts";
import { splitPullRequest } from "#web/features/pull-requests/pull-requests.tsx";
import { maximumFoldedCommits } from "#web/features/repository-history/history-worker-protocol.ts";
import { cn } from "#web/lib/utils.ts";

export function CommitMessage({
  subject,
  labels,
  order,
  foldedCommits,
}: {
  readonly subject: string;
  readonly labels: readonly RepositoryHistoryRefTarget[];
  readonly order: number;
  readonly foldedCommits: number | undefined;
}) {
  const [title, pullRequest] = splitPullRequest(subject);
  const { viewport, content, edges, measure, scroll } = useHorizontalScroll();
  return (
    <>
      <div className="relative z-[2] h-full min-w-0">
        <section
          ref={viewport}
          className={`${horizontalScrollViewport} ${edges.room ? "" : "invisible"}`}
          inert={!edges.room}
          onScroll={measure}
          aria-label={`Commit message ${subject}`}
          data-commit-message
          tabIndex={-1}
        >
          <div className="flex h-full w-full items-center gap-2 whitespace-nowrap pr-1.5">
            {order > 0 ? (
              <span className="grid h-4 min-w-4 shrink-0 place-items-center rounded-control bg-foreground/15 px-1 font-mono text-badge font-semibold">
                {order}
              </span>
            ) : null}
            <span className="flex min-w-0 whitespace-pre @max-[760px]/graph:block @max-[760px]/graph:overflow-hidden @max-[760px]/graph:text-ellipsis">
              <span className="truncate">{title}</span>
              <span className="shrink-0 self-center text-meta text-muted-foreground @max-[760px]/graph:inline-block">
                {pullRequest}
              </span>
            </span>
            <div
              ref={content}
              className={cn(
                "flex max-w-3/5 shrink-0 gap-2 @max-[520px]/graph:max-w-[45%]",
                foldedCommits === undefined && labels.length === 0 && "hidden",
              )}
            >
              {foldedCommits === undefined ? null : (
                <span
                  className="shrink-0 cursor-pointer text-meta text-muted-foreground hover:text-foreground"
                  data-merge-toggle
                >
                  {foldedCommits === maximumFoldedCommits
                    ? `${foldedCommits}+ folded`
                    : `${foldedCommits} folded`}
                </span>
              )}
              <CommitRefLabels labels={labels} />
            </div>
          </div>
        </section>
        {edges.room && edges.left ? (
          <HorizontalScrollButton
            direction={-1}
            label="Scroll message left"
            background="bg-[var(--graph-row-background)]"
            onScroll={scroll}
          />
        ) : null}
        {edges.room && edges.right ? (
          <HorizontalScrollButton
            direction={1}
            label="Scroll message right"
            background="bg-[var(--graph-row-background)]"
            onScroll={scroll}
          />
        ) : null}
      </div>
      {edges.room ? null : (
        <Popover>
          <PopoverTrigger
            className="absolute inset-y-0 z-[3] bg-[var(--graph-row-background)] px-2 text-body text-muted-foreground"
            style={{ right: graphMetadataWidth }}
            onClick={(event) => event.stopPropagation()}
            tabIndex={-1}
            aria-label="Show message hidden by wide graph"
          >
            More ›
          </PopoverTrigger>
          <PopoverContent
            className="max-w-[calc(100vw-24px)]"
            aria-label="Commit message"
          >
            <p className="mb-3 break-words text-body">{subject}</p>
            <div className="overflow-x-auto">
              <CommitRefLabels labels={labels} />
            </div>
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}

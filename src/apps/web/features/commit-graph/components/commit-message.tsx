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
import { maximumFoldedCommits } from "#web/features/repository-history/history-worker-protocol.ts";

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
          <div className="flex h-full w-full items-center gap-2 whitespace-nowrap">
            {order > 0 ? (
              <span className="grid h-4 min-w-4 shrink-0 place-items-center rounded-control bg-primary/25 px-1 font-mono text-badge font-semibold">
                {order}
              </span>
            ) : null}
            <span
              className={
                labels.length === 0 && foldedCommits === undefined
                  ? "shrink-0"
                  : "truncate"
              }
            >
              {subject}
            </span>
            <div ref={content} className="flex max-w-3/5 shrink-0 gap-2">
              {foldedCommits === undefined ? null : (
                <span
                  className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
                  data-merge-toggle
                >
                  {foldedCommits === maximumFoldedCommits
                    ? `${foldedCommits}+ commits`
                    : `+${foldedCommits} ${foldedCommits === 1 ? "commit" : "commits"}`}
                </span>
              )}
              <CommitRefLabels labels={labels} />
              <span className="w-4 shrink-0" />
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

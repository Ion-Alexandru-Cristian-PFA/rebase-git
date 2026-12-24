import { IconFile } from "@tabler/icons-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, useEffect, useRef } from "react";
import type {
  RepositoryCommit,
  RepositoryHistoryRefTarget,
} from "#contracts/repository-history/repository-history.contract.ts";
import {
  parseSearchTokens,
  type SearchToken,
} from "#web/features/repository-history/history-search.ts";
import { shortDate } from "#web/lib/age-label.ts";
import { distinctLabels } from "#web/lib/distinct-labels.ts";

export function HistorySearchResults({
  commits,
  files,
  refTargets,
  text,
  id,
  selected,
  busy,
  onNavigate,
  onLoadMore,
}: {
  readonly commits: readonly RepositoryCommit[];
  readonly files: ReadonlyMap<string, readonly string[]>;
  readonly refTargets: readonly RepositoryHistoryRefTarget[];
  readonly text: string;
  readonly id: string;
  readonly selected: number;
  readonly busy: boolean;
  readonly onNavigate: (index: number) => void;
  readonly onLoadMore: () => void;
}) {
  const tokens = parseSearchTokens(text);
  const words = tokens.map(({ value }) => value);
  const viewport = useRef<HTMLElement>(null);
  const rows = useVirtualizer({
    count: commits.length,
    getScrollElement: () => viewport.current,
    getItemKey: (index) => commits[index]?.oid ?? index,
    estimateSize: () => 72,
    overscan: 3,
  });
  useEffect(() => {
    if (selected >= 0) rows.scrollToIndex(selected, { align: "auto" });
  }, [selected, rows]);
  const loadNearEnd = () => {
    const element = viewport.current;
    if (
      element !== null &&
      element.scrollTop + element.clientHeight >= element.scrollHeight - 80
    )
      onLoadMore();
  };
  return (
    <section
      ref={viewport}
      aria-label="Search matches"
      className="max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      onScroll={loadNearEnd}
      onWheel={(event) => {
        if (event.deltaY > 0) loadNearEnd();
      }}
    >
      <div className="relative w-full" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((row) => {
          const commit = commits[row.index];
          if (commit === undefined) return null;
          const paths = files.get(commit.oid);
          return (
            <div
              key={row.key}
              data-index={row.index}
              ref={rows.measureElement}
              className="absolute top-0 left-0 w-full"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              <button
                type="button"
                id={searchResultId(id, commit.oid)}
                aria-current={selected === row.index ? "true" : undefined}
                className="flex w-full flex-col gap-1 rounded-control px-2 py-2 text-left text-body leading-5 outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-40 aria-current:bg-accent"
                disabled={busy}
                onClick={() => onNavigate(row.index)}
              >
                <span className="w-full whitespace-normal [overflow-wrap:anywhere]">
                  <Highlighted text={commit.subject} words={words} />
                </span>
                <span className="flex w-full flex-wrap items-start gap-x-3 text-muted-foreground">
                  {paths === undefined ? (
                    <span className="min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere]">
                      <Highlighted text={commit.author.name} words={words} />
                      {` · ${shortDate(
                        new Date(commit.committer.timestampSeconds * 1_000),
                        new Date(),
                      )}`}
                      {unseenMatches(commit, refTargets, tokens).map((text) => (
                        <Fragment key={text}>
                          {" · "}
                          <Highlighted text={text} words={words} />
                        </Fragment>
                      ))}
                    </span>
                  ) : (
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <IconFile
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                      />
                      <span className="truncate">{fileLabels(paths)}</span>
                    </span>
                  )}
                  <span className="shrink-0">
                    <Highlighted text={commit.oid.slice(0, 8)} words={words} />
                  </span>
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function searchResultId(results: string, oid: string) {
  return `${results}-${oid}`;
}

function Highlighted({
  text,
  words,
}: {
  readonly text: string;
  readonly words: readonly string[];
}) {
  if (words.length === 0) return text;
  const pattern = new RegExp(
    `(${[...words]
      .sort((left, right) => right.length - left.length)
      .map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"))
      .join("|")})`,
    "i",
  );
  let offset = 0;
  return text.split(pattern).map((part, index) => {
    const key = offset;
    offset += part.length;
    return index % 2 === 0 ? (
      part
    ) : (
      <mark
        className="rounded-[3px] bg-amber-300/35 text-inherit dark:bg-amber-400/25"
        key={key}
      >
        {part}
      </mark>
    );
  });
}

function unseenMatches(
  { oid, subject, author }: RepositoryCommit,
  refTargets: readonly RepositoryHistoryRefTarget[],
  tokens: readonly SearchToken[],
) {
  const shown = [author.name, subject, oid].join("\n").toLowerCase();
  const unseen = tokens.filter(
    ({ kind, value }) => kind === "ref" || !shown.includes(value),
  );
  if (unseen.length === 0) return [];
  return [
    author.email,
    ...refTargets.filter((ref) => ref.oid === oid).map(({ name }) => name),
  ].filter((text) =>
    unseen.some(({ value }) => text.toLowerCase().includes(value)),
  );
}

function fileLabels(paths: readonly string[]) {
  const labels = distinctLabels(
    paths.map((path) => ({
      name: path.slice(path.lastIndexOf("/") + 1),
      path,
    })),
  );
  return paths.map((path) => labels.get(path)).join(", ");
}

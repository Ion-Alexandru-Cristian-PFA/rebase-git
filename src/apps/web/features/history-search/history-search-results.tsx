import { IconFile } from "@tabler/icons-react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef } from "react";
import type { SearchMatch } from "#contracts/history-search/history-search.contract.ts";
import type {
  RepositoryCommit,
  RepositoryHistoryRefTarget,
} from "#contracts/repository-history/repository-history.contract.ts";
import { splitPullRequest } from "#web/features/pull-requests/pull-requests.tsx";
import {
  parseSearchTokens,
  type SearchToken,
} from "#web/features/repository-history/history-search.ts";
import { commitDate } from "#web/lib/age-label.ts";
import { distinctLabels } from "#web/lib/distinct-labels.ts";

const lateMatch = 40;

export function HistorySearchResults({
  commits,
  matches,
  refTargets,
  text,
  phrase,
  id,
  selected,
  busy,
  onHighlight,
  onNavigate,
  onLoadMore,
}: {
  readonly commits: readonly RepositoryCommit[];
  readonly matches: ReadonlyMap<string, SearchMatch>;
  readonly refTargets: readonly RepositoryHistoryRefTarget[];
  readonly text: string;
  readonly phrase: boolean;
  readonly id: string;
  readonly selected: number;
  readonly busy: boolean;
  readonly onHighlight: (oid: string) => void;
  readonly onNavigate: (index: number) => void;
  readonly onLoadMore: () => void;
}) {
  const tokens = phrase ? [] : parseSearchTokens(text);
  const free = wordsOf(tokens, "any");
  const words = phrase ? [text] : free;
  const people = wordsOf(tokens, "any", "author");
  const refNames = wordsOf(tokens, "any", "ref");
  const exact = phrase && /\p{Lu}/u.test(text);
  const viewport = useRef<HTMLElement>(null);
  const rows = useVirtualizer({
    count: commits.length,
    getScrollElement: () => viewport.current,
    getItemKey: (index) => commits[index]?.oid ?? index,
    estimateSize: () => 28,
    overscan: 3,
    scrollPaddingEnd: 32,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      return selected < 0 ||
        selected >= commits.length ||
        indexes.includes(selected)
        ? indexes
        : [...indexes, selected].sort((left, right) => left - right);
    },
  });
  useEffect(() => {
    if (selected >= 0) rows.scrollToIndex(selected, { align: "auto" });
  }, [selected, rows]);
  const limit = Math.min(366, window.innerHeight * 0.6);
  const lastWhole = rows.measurementsCache.findLast(({ end }) => end <= limit);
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
      className="overflow-y-auto overscroll-contain p-1 [scrollbar-gutter:stable]"
      style={{ maxHeight: (lastWhole?.end ?? limit) + 8 }}
      onScroll={loadNearEnd}
      onWheel={(event) => {
        if (event.deltaY > 0) loadNearEnd();
      }}
    >
      <div className="relative w-full" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((row) => {
          const commit = commits[row.index];
          if (commit === undefined) return null;
          const [title, pullRequest] = splitPullRequest(commit.subject);
          const match = matches.get(commit.oid);
          const paths = match?.paths ?? [];
          const { email, refs } = unseenMatches(commit, refTargets, tokens);
          const hint =
            match !== undefined ? (
              (match.line ?? "") === "" ? null : (
                <Highlighted
                  text={match.line ?? ""}
                  words={words}
                  exact={exact}
                />
              )
            ) : email === "" && refs === "" ? null : (
              <>
                <Highlighted text={email} words={people} />
                {email === "" || refs === "" ? null : " · "}
                <Highlighted text={refs} words={refNames} />
              </>
            );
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
                tabIndex={-1}
                id={searchResultId(id, commit.oid)}
                aria-current={selected === row.index ? "true" : undefined}
                className="relative flex w-full flex-col rounded-control px-2 py-1 text-left text-body leading-5 outline-none disabled:opacity-40 aria-current:menu-selected"
                disabled={busy}
                onClick={() => onNavigate(row.index)}
                onPointerMove={() => onHighlight(commit.oid)}
              >
                <span className="flex w-full items-baseline gap-3">
                  <span className="flex min-w-0 flex-1 whitespace-pre">
                    {titleParts(title, words, exact).map((part, index) => (
                      <span
                        key={index === 0 ? "start" : "match"}
                        className={`overflow-hidden text-ellipsis ${index === 0 ? "min-w-24" : "min-w-0 shrink-[0.01]"}`}
                      >
                        <Highlighted text={part} words={words} exact={exact} />
                      </span>
                    ))}
                    <span className="shrink-0">
                      <Highlighted
                        text={pullRequest}
                        words={words}
                        exact={exact}
                      />
                    </span>
                  </span>
                  <span className="w-25 shrink-0 truncate text-meta text-muted-foreground max-sm:hidden">
                    <Highlighted text={commit.author.name} words={people} />
                  </span>
                  <span className="shrink-0 font-mono text-meta text-muted-foreground">
                    <Highlighted text={commit.oid.slice(0, 8)} words={free} />
                  </span>
                  <span className="w-19 shrink-0 text-right text-meta text-muted-foreground tabular-nums">
                    {commitDate(commit.committer.timestampSeconds)}
                  </span>
                </span>
                {paths.length === 0 ? (
                  hint === null ? null : (
                    <span className="w-full truncate text-meta text-muted-foreground">
                      {hint}
                    </span>
                  )
                ) : (
                  <span className="flex w-full items-center gap-1.5 text-meta text-muted-foreground">
                    <IconFile
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                    <span className="truncate">{fileLabels(paths)}</span>
                  </span>
                )}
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
  exact = false,
}: {
  readonly text: string;
  readonly words: readonly string[];
  readonly exact?: boolean;
}) {
  if (words.length === 0) return text;
  const pattern = wordPattern(words, exact);
  let offset = 0;
  return text.split(pattern).map((part, index) => {
    const key = offset;
    offset += part.length;
    return index % 2 === 0 ? (
      part
    ) : (
      <mark
        className="rounded-[3px] bg-primary/20 text-foreground in-aria-current:bg-primary in-aria-current:text-primary-foreground dark:bg-primary/35 dark:in-aria-current:bg-primary"
        key={key}
      >
        {part}
      </mark>
    );
  });
}

function wordPattern(words: readonly string[], exact: boolean) {
  return new RegExp(
    `(${[...words]
      .sort((left, right) => right.length - left.length)
      .map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"))
      .join("|")})`,
    exact ? "" : "i",
  );
}

function titleParts(title: string, words: readonly string[], exact: boolean) {
  const at = words.length === 0 ? -1 : title.search(wordPattern(words, exact));
  return at < lateMatch ? [title] : [title.slice(0, at), title.slice(at)];
}

function wordsOf(
  tokens: readonly SearchToken[],
  ...kinds: readonly SearchToken["kind"][]
) {
  return tokens
    .filter(({ kind }) => kinds.includes(kind))
    .map(({ value }) => value);
}

function unseenMatches(
  { oid, subject, author }: RepositoryCommit,
  refTargets: readonly RepositoryHistoryRefTarget[],
  tokens: readonly SearchToken[],
) {
  const name = author.name.toLowerCase();
  const shown = [name, subject.toLowerCase(), oid].join("\n");
  const unseen = tokens.filter(
    ({ kind, value }) =>
      kind === "ref" || !(kind === "author" ? name : shown).includes(value),
  );
  const holds = (text: string, words: readonly string[]) =>
    words.some((word) => text.toLowerCase().includes(word));
  const refWords = wordsOf(unseen, "any", "ref");
  return {
    email: holds(author.email, wordsOf(unseen, "any", "author"))
      ? author.email
      : "",
    refs: refTargets
      .filter((ref) => ref.oid === oid && holds(ref.name, refWords))
      .map((ref) => ref.name)
      .join(" · "),
  };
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

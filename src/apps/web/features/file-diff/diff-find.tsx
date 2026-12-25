import type { FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import { IconChevronDown, IconChevronUp, IconX } from "@tabler/icons-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "#web/components/ui/button.tsx";
import { SearchInput } from "#web/components/ui/input.tsx";
import { fileHunks, oldThenNew } from "#web/features/file-diff/diff-lines.ts";
import type { DiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import {
  findableDiff,
  isReachable,
  isShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";

export interface DiffMatch {
  readonly side: "additions" | "deletions";
  readonly line: number;
  readonly column: number;
  readonly unchanged?: true;
}

export interface DiffFind {
  readonly query: string;
  readonly current: DiffMatch | undefined;
  readonly inChanges?: true;
}

type Searched = Pick<
  FileDiffMetadata,
  "hunks" | "isPartial" | "additionLines" | "deletionLines"
>;

type Side = DiffMatch["side"];

export function findInDiff(
  { hunks, isPartial, additionLines, deletionLines }: Searched,
  query: string,
  inOrder = false,
): readonly DiffMatch[] {
  const wanted = query.toLowerCase();
  if (wanted === "") return [];
  const matches: DiffMatch[] = [];
  const search = (
    side: Side,
    from: number,
    to: number,
    first = from,
    place: Pick<DiffMatch, "unchanged"> = {},
  ) => {
    const lines = side === "deletions" ? deletionLines : additionLines;
    for (let at = from; at < to; at++)
      for (const column of columnsOf((lines[at] ?? "").toLowerCase(), wanted))
        matches.push({ side, line: first + at - from + 1, column, ...place });
  };
  const searchUnchanged = (from: number, to: number) => {
    if (!isPartial) search("additions", from, to, from, { unchanged: true });
  };
  let searched = 0;
  fileHunks({ hunks, isPartial }).forEach(({ hunkContent }, hunk) => {
    const read = oldThenNew(hunks[hunk]?.hunkContent ?? []);
    oldThenNew(hunkContent).forEach((shown, part) => {
      const content = read[part] ?? shown;
      const from = content.additionLineIndex;
      searchUnchanged(searched, from);
      if (content.type === "change")
        search(
          "deletions",
          content.deletionLineIndex,
          content.deletionLineIndex + content.deletions,
          shown.deletionLineIndex,
        );
      searched =
        from + (content.type === "change" ? content.additions : content.lines);
      search("additions", from, searched, shown.additionLineIndex);
    });
  });
  searchUnchanged(searched, additionLines.length);
  if (inOrder) return matches;
  return matches.toSorted(
    (left, right) => Number(left.unchanged ?? 0) - Number(right.unchanged ?? 0),
  );
}

export function findChange(metadata: Searched, query: string) {
  const files = {
    deletions: metadata.deletionLines,
    additions: metadata.additionLines,
  };
  const shown = fileHunks(metadata);
  for (const [hunk, { hunkContent }] of metadata.hunks.entries()) {
    const places = oldThenNew(shown[hunk]?.hunkContent ?? []);
    for (const [part, content] of oldThenNew(hunkContent).entries()) {
      if (content.type !== "change") continue;
      const place = places[part] ?? content;
      const sides = [
        [
          "deletions",
          content.deletionLineIndex,
          content.deletions,
          place.deletionLineIndex,
        ],
        [
          "additions",
          content.additionLineIndex,
          content.additions,
          place.additionLineIndex,
        ],
      ] as const;
      for (const [side, from, count, first] of sides)
        for (let at = 0; at < count; at++) {
          const [column] = columnsAsSearched(
            files[side][from + at] ?? "",
            query,
          );
          if (column !== undefined)
            return { hunk, match: { side, line: first + at + 1, column } };
        }
    }
  }
  return undefined;
}

export function columnsAsSearched(text: string, query: string) {
  const wanted = query.toLowerCase();
  return wanted === query
    ? columnsOf(text.toLowerCase(), wanted)
    : columnsOf(text, query);
}

export function columnsOf(text: string, wanted: string) {
  const columns: number[] = [];
  for (
    let column = text.indexOf(wanted);
    column >= 0;
    column = text.indexOf(wanted, column + wanted.length)
  )
    columns.push(column);
  return columns;
}

export function useDiffFind(
  metadata: Searched | undefined,
  {
    value,
    expanded,
    expand,
    searchWhole,
    wholeFailed,
  }: Pick<
    DiffRead,
    "value" | "expanded" | "expand" | "searchWhole" | "wholeFailed"
  >,
  region: RefObject<HTMLElement | null>,
  reveal: (range: SelectedLineRange) => void,
) {
  const [unfolded, setUnfolded] = useState(false);
  const inOrder = expanded && !unfolded;
  const search = useCallback(
    (query: string) =>
      metadata === undefined ? [] : findInDiff(metadata, query, inOrder),
    [metadata, inOrder],
  );
  const { show, query, current, bar } = useFind(region, search, {
    onCurrent: (match) => {
      if (match.unchanged && !expanded) {
        setUnfolded(true);
        expand(true);
      }
      reveal({ start: match.line, end: match.line, side: match.side });
    },
    incomplete: value?.kind === "partial",
    none:
      value?.kind !== "partial"
        ? "None"
        : wholeFailed
          ? "None in changes"
          : "Searching…",
    onClose: () => {
      if (unfolded && expanded) expand(false);
      setUnfolded(false);
    },
  });
  const searches = query !== undefined && query !== "";
  const readWhole = useEffectEvent(searchWhole);
  useEffect(() => {
    readWhole(searches);
    return () => readWhole(false);
  }, [searches]);
  return {
    show,
    find: query === undefined ? undefined : { query, current },
    bar,
  };
}

let openFind: { readonly query: string; readonly end: () => void } | undefined;

export function useFind<Match>(
  region: RefObject<HTMLElement | null>,
  search: (query: string) => readonly Match[],
  {
    onCurrent,
    field = "Find in file",
    none,
    incomplete = false,
    onClose,
  }: {
    readonly field?: string;
    readonly none: string;
    readonly incomplete?: boolean;
    readonly onCurrent: (match: Match) => void;
    readonly onClose?: () => void;
  },
) {
  const [query, setQuery] = useState<string>();
  const [index, setIndex] = useState(0);
  const [steps, setSteps] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const matches = useMemo(
    () => (query === undefined ? [] : search(query)),
    [search, query],
  );
  const position = Math.min(index, matches.length - 1);
  const current = matches[position];
  const showCurrent = useEffectEvent(onCurrent);
  useEffect(() => {
    if (steps >= 0 && current !== undefined) showCurrent(current);
  }, [current, steps]);
  const opener = useRef<Element>(null);
  const show = () => {
    if (query === undefined) {
      opener.current = document.activeElement;
      setQuery(openFind?.query ?? "");
      openFind?.end();
    }
    input.current?.focus();
    input.current?.select();
  };
  const open = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      !isShortcut("find", event) ||
      findableDiff(event.target) !== region.current ||
      region.current === null
    )
      return;
    event.preventDefault();
    show();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => open(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  const end = useEffectEvent(() => {
    setQuery(undefined);
    setIndex(0);
    onClose?.();
  });
  useEffect(() => {
    if (query === undefined) return;
    const session = { query, end: () => end() };
    openFind = session;
    return () => {
      if (openFind === session) openFind = undefined;
    };
  }, [query]);
  const close = () => {
    openFind?.end();
    const from = opener.current;
    const pane = region.current?.closest("[data-diff-pane]") ?? region.current;
    const target =
      from instanceof HTMLElement && isReachable(from) && pane?.contains(from)
        ? from
        : (region.current?.querySelector<HTMLElement>("[role=listbox]") ??
          region.current);
    target?.focus({ preventScroll: true });
  };
  const step = (by: 1 | -1) => {
    setIndex((position + by + matches.length) % Math.max(matches.length, 1));
    setSteps((taken) => taken + 1);
  };
  return {
    show,
    query,
    current,
    steps,
    bar:
      query === undefined ? null : (
        <search
          className="ml-auto flex shrink-0 items-center gap-0.5 @max-[34rem]:order-last @max-[34rem]:basis-full"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <SearchInput
            aria-label={field}
            autoFocus
            className="w-52 @max-[34rem]:w-auto @max-[34rem]:flex-1"
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key !== "Enter")
                return;
              step(event.shiftKey ? -1 : 1);
              event.preventDefault();
              event.stopPropagation();
            }}
            placeholder={field}
            ref={input}
            value={query}
            count={
              query === ""
                ? ""
                : matches.length === 0
                  ? none
                  : `${position + 1}/${matches.length}${incomplete ? "+" : ""}`
            }
          />
          <Button
            aria-label="Previous match"
            disabled={matches.length === 0}
            onClick={() => step(-1)}
            size="icon-xs"
            variant="ghost"
          >
            <IconChevronUp aria-hidden="true" />
          </Button>
          <Button
            aria-label="Next match"
            disabled={matches.length === 0}
            onClick={() => step(1)}
            size="icon-xs"
            variant="ghost"
          >
            <IconChevronDown aria-hidden="true" />
          </Button>
          <Button
            aria-label="Close find"
            onClick={close}
            size="icon-xs"
            variant="ghost"
          >
            <IconX aria-hidden="true" />
          </Button>
        </search>
      ),
  };
}

export const findCSS =
  "::highlight(diff-find) { background-color: color-mix(in srgb, var(--primary) 30%, transparent); color: var(--foreground); } ::highlight(diff-find-current) { background-color: var(--primary); color: var(--primary-foreground); }";

export function markMatches(
  container: HTMLElement,
  find: DiffFind,
): readonly Range[] {
  const all: Range[] = [];
  const chosen: Range[] = [];
  const wanted = find.query.toLowerCase();
  if (wanted !== "")
    for (const line of container.shadowRoot?.querySelectorAll<HTMLElement>(
      "[data-line]",
    ) ?? []) {
      const { current, inChanges, query } = find;
      if (inChanges && !line.dataset.lineType?.startsWith("change-")) continue;
      const deleted = line.dataset.lineType === "change-deletion";
      const holdsCurrent =
        current !== undefined &&
        Number(line.dataset.line) === current.line &&
        deleted === (current.side === "deletions");
      const text = line.textContent ?? "";
      for (const column of inChanges
        ? columnsAsSearched(text, query)
        : columnsOf(text.toLowerCase(), wanted)) {
        const range = textRange(line, column, column + wanted.length);
        if (range === undefined) continue;
        if (holdsCurrent && column === current.column) chosen.push(range);
        else all.push(range);
      }
    }
  paintMatches(container, all, chosen);
  return chosen;
}

const painted = new Map<
  Element,
  { readonly all: readonly Range[]; readonly chosen: readonly Range[] }
>();

export function paintMatches(
  owner: Element,
  all: readonly Range[],
  chosen: readonly Range[],
) {
  painted.set(owner, { all, chosen });
  repaint();
}

export function clearMatches(owner: Element) {
  if (painted.delete(owner)) repaint();
}

function repaint() {
  if (painted.size === 0) {
    CSS.highlights.delete("diff-find");
    CSS.highlights.delete("diff-find-current");
    return;
  }
  const marks = [...painted.values()];
  CSS.highlights.set(
    "diff-find",
    new Highlight(...marks.flatMap(({ all }) => all)),
  );
  CSS.highlights.set(
    "diff-find-current",
    new Highlight(...marks.flatMap(({ chosen }) => chosen)),
  );
}

const matchRoom = 12;

export function showColumns(range: Range) {
  const code = range.startContainer.parentElement?.closest("[data-code]");
  if (code == null) return;
  const { left, right } = code.getBoundingClientRect();
  const gutter =
    code.querySelector("[data-gutter]")?.getBoundingClientRect().width ?? 0;
  const text = range.getBoundingClientRect();
  if (text.left < left + gutter + matchRoom)
    code.scrollLeft -= left + gutter + matchRoom - text.left;
  else if (text.right > right - matchRoom)
    code.scrollLeft += text.right - right + matchRoom;
}

export function textRange(line: HTMLElement, start: number, end: number) {
  const range = document.createRange();
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let started = false;
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    const length = node.nodeValue?.length ?? 0;
    if (!started && start < offset + length) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (started && end <= offset + length) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset += length;
  }
  return undefined;
}

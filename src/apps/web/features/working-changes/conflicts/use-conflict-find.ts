import type { Virtualizer } from "@tanstack/react-virtual";
import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
} from "react";
import type { ConflictExcerpt } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import {
  clearMatches,
  columnsOf,
  paintMatches,
  showColumns,
  textRange,
  useFind,
} from "#web/features/file-diff/diff-find.tsx";

interface ConflictMatch {
  readonly excerpt: number;
  readonly row: number;
  readonly column: number;
}

const marker = /^(<{7}|\|{7}|={7}|>{7})(\s|$)/;
const markerQuery = /^(<{7}|\|{7}|={7}|>{7})/;
const isSkipped = (line: string, query: string) =>
  marker.test(line) && !markerQuery.test(query);
const shownRows =
  "[data-content] > :not([data-merge-conflict-actions], [data-content-buffer])";

export function useConflictFind(
  excerpts: readonly ConflictExcerpt[],
  region: RefObject<HTMLElement | null>,
  pane: RefObject<HTMLElement | null>,
  excerptRows: Virtualizer<HTMLElement, Element>,
  onMatch: (excerpt: number, row: number) => void,
  whole: boolean,
) {
  const unseen = useRef<ConflictMatch>(undefined);
  const search = useCallback(
    (query: string) => findInExcerpts(excerpts, query),
    [excerpts],
  );
  const { query, current, steps, bar } = useFind(region, search, {
    field: whole ? "Find in file" : "Find in conflicts",
    none: whole ? "None" : "None shown",
    onCurrent: (match) => {
      unseen.current = match;
      onMatch(match.excerpt, match.row);
      excerptRows.scrollToIndex(match.excerpt, { align: "auto" });
    },
  });
  const paint = useEffectEvent(() => {
    const wanted = query?.toLowerCase() ?? "";
    const owner = pane.current;
    if (owner === null) return;
    if (wanted === "") return clearMatches(owner);
    const all: Range[] = [];
    const chosen: Range[] = [];
    for (const item of pane.current?.querySelectorAll<HTMLElement>(
      "[data-index]",
    ) ?? []) {
      const field = item.querySelector("textarea");
      if (field !== null && current?.excerpt === Number(item.dataset.index)) {
        if (unseen.current === current && document.activeElement !== field)
          selectMatch(field, current, wanted.length, pane.current);
        unseen.current = undefined;
        continue;
      }
      const rows =
        item
          .querySelector("diffs-container")
          ?.shadowRoot?.querySelectorAll<HTMLElement>(shownRows) ?? [];
      for (const [row, line] of [...rows].entries()) {
        const text = line.textContent ?? "";
        if (isSkipped(text, wanted)) continue;
        for (const column of columnsOf(text.toLowerCase(), wanted)) {
          const range = textRange(line, column, column + wanted.length);
          if (range === undefined) continue;
          const isCurrent =
            current?.excerpt === Number(item.dataset.index) &&
            current.row === row &&
            current.column === column;
          (isCurrent ? chosen : all).push(range);
          if (isCurrent && unseen.current === current) {
            unseen.current = undefined;
            line.scrollIntoView({ block: "center" });
            showColumns(range);
          }
        }
      }
    }
    paintMatches(owner, all, chosen);
  });
  useEffect(() => {
    if (steps >= 0 && (query !== undefined || current !== undefined)) paint();
  }, [query, current, steps]);
  const finding = query !== undefined;
  useEffect(() => {
    const owner = pane.current;
    if (finding && owner !== null) return () => clearMatches(owner);
  }, [finding, pane]);
  return { bar, onShown: () => paint() };
}

function selectMatch(
  field: HTMLTextAreaElement,
  { row, column }: ConflictMatch,
  length: number,
  pane: HTMLElement | null,
) {
  const above = field.value.split("\n").slice(0, row);
  const start =
    above.reduce((offset, line) => offset + line.length + 1, 0) + column;
  field.setSelectionRange(start, start + length);
  if (pane === null) return;
  const lineHeight = Number.parseFloat(getComputedStyle(field).lineHeight);
  const top =
    field.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  pane.scrollBy({ top: top + row * lineHeight - pane.clientHeight / 2 });
}

export function findInExcerpts(
  excerpts: readonly ConflictExcerpt[],
  query: string,
): readonly ConflictMatch[] {
  const wanted = query.toLowerCase();
  if (wanted === "") return [];
  return excerpts.flatMap(({ text }, excerpt) =>
    text.split("\n").flatMap((line, row) =>
      isSkipped(line, wanted)
        ? []
        : columnsOf(line.toLowerCase(), wanted).map((column) => ({
            excerpt,
            row,
            column,
          })),
    ),
  );
}

import type {
  FileDiffMetadata,
  Hunk,
  SelectedLineRange,
  SelectionSide,
} from "@pierre/diffs";

type HunkLines = Pick<Hunk, "hunkContent">;

export function fileHunks({
  hunks,
  isPartial,
}: Pick<FileDiffMetadata, "hunks" | "isPartial">): readonly HunkLines[] {
  if (!isPartial) return hunks;
  return hunks.map((hunk) => ({
    hunkContent: hunk.hunkContent.map((content) => ({
      ...content,
      additionLineIndex:
        content.additionLineIndex -
        hunk.additionLineIndex +
        hunk.additionStart -
        1,
      deletionLineIndex:
        content.deletionLineIndex -
        hunk.deletionLineIndex +
        hunk.deletionStart -
        1,
    })),
  }));
}

export function stepLineSelection(
  hunks: readonly HunkLines[],
  from: SelectedLineRange | null,
  step: 1 | -1,
  extend: boolean,
) {
  const rows = hunks.flatMap(hunkRows);
  const find = (line: number, side: SelectionSide = "additions") =>
    rows.findIndex(
      (row) => (side === "deletions" ? row.old : row.next) === line,
    );
  let end =
    (from === null
      ? step === 1
        ? -1
        : rows.length
      : find(from.end, from.endSide ?? from.side)) + step;
  while (rows[end]?.id === "") end += step;
  const start = extend && from !== null ? find(from.start, from.side) : end;
  const first = rows[start];
  const last = rows[end];
  if (first === undefined || last === undefined) return null;
  const { line, side } = rowPoint(first);
  const cursor = rowPoint(last);
  return {
    range: { start: line, side, end: cursor.line, endSide: cursor.side },
    cursor: { start: cursor.line, end: cursor.line, side: cursor.side },
    lines: rows
      .slice(Math.min(start, end), Math.max(start, end) + 1)
      .flatMap((row) => (row.id ? [row.id] : [])),
  };
}

function rowPoint(row: ReturnType<typeof hunkRows>[number]) {
  return row.next > 0
    ? { line: row.next, side: "additions" as const }
    : { line: row.old, side: "deletions" as const };
}

export function hunkAnchorLine({ hunkContent: [first] }: HunkLines) {
  return first?.type === "context" ? first.additionLineIndex + first.lines : 0;
}

function hunkRows(hunk: HunkLines) {
  return hunk.hunkContent.flatMap((content) =>
    content.type === "change"
      ? [
          ...Array.from({ length: content.deletions }, (_, i) => ({
            old: content.deletionLineIndex + i + 1,
            next: 0,
            id: `-${content.deletionLineIndex + i + 1}`,
          })),
          ...Array.from({ length: content.additions }, (_, i) => ({
            old: 0,
            next: content.additionLineIndex + i + 1,
            id: `+${content.additionLineIndex + i + 1}`,
          })),
        ]
      : Array.from({ length: content.lines }, (_, i) => ({
          old: content.deletionLineIndex + i + 1,
          next: content.additionLineIndex + i + 1,
          id: "",
        })),
  );
}

export function hunkLines(hunk: HunkLines) {
  return hunkRows(hunk).flatMap((row) => (row.id ? [row.id] : []));
}

export function hunkRange(hunk: HunkLines): SelectedLineRange | null {
  const changes = hunk.hunkContent.flatMap((content) =>
    content.type === "change" ? [content] : [],
  );
  const first = changes[0];
  const last = changes.at(-1);
  if (!first || !last) return null;
  return {
    ...(first.deletions > 0
      ? { start: first.deletionLineIndex + 1, side: "deletions" }
      : { start: first.additionLineIndex + 1, side: "additions" }),
    ...(last.additions > 0
      ? { end: last.additionLineIndex + last.additions, endSide: "additions" }
      : { end: last.deletionLineIndex + last.deletions, endSide: "deletions" }),
  };
}

export function selectedDiffLines(
  diff: { readonly hunks: readonly HunkLines[] },
  range: SelectedLineRange | null,
) {
  if (range === null) return [];
  const side = range.side ?? "additions";
  const endSide = range.endSide ?? side;
  if (side === endSide) {
    const low = Math.min(range.start, range.end);
    const high = Math.max(range.start, range.end);
    const line = (row: ReturnType<typeof hunkRows>[number]) =>
      side === "deletions" ? row.old : row.next;
    return diff.hunks
      .filter((hunk) => overlaps(hunkSpan(hunk, side), low, high))
      .flatMap(hunkRows)
      .filter((row) => row.id && line(row) >= low && line(row) <= high)
      .map((row) => row.id);
  }
  const first = diff.hunks.findIndex((hunk) =>
    overlaps(hunkSpan(hunk, side), range.start, range.start),
  );
  const last = diff.hunks.findIndex((hunk) =>
    overlaps(hunkSpan(hunk, endSide), range.end, range.end),
  );
  if (first < 0 || last < 0) return [];
  const rows = diff.hunks
    .slice(Math.min(first, last), Math.max(first, last) + 1)
    .flatMap(hunkRows);
  const start = rows.findIndex(
    (row) => (side === "deletions" ? row.old : row.next) === range.start,
  );
  const end = rows.findIndex(
    (row) => (endSide === "deletions" ? row.old : row.next) === range.end,
  );
  return start < 0 || end < 0
    ? []
    : rows
        .slice(Math.min(start, end), Math.max(start, end) + 1)
        .flatMap((row) => (row.id ? [row.id] : []));
}

function hunkSpan({ hunkContent }: HunkLines, side: "deletions" | "additions") {
  const first = hunkContent[0];
  const last = hunkContent.at(-1);
  if (first === undefined || last === undefined) return null;
  const index = (content: typeof first) =>
    side === "deletions"
      ? content.deletionLineIndex
      : content.additionLineIndex;
  const length =
    last.type === "context"
      ? last.lines
      : side === "deletions"
        ? last.deletions
        : last.additions;
  return { from: index(first) + 1, to: index(last) + length };
}

function overlaps(
  span: { readonly from: number; readonly to: number } | null,
  start: number,
  end: number,
) {
  return span !== null && span.from <= end && span.to >= start;
}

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

type HunkContent = Hunk["hunkContent"][number];

export function oldThenNew(content: readonly HunkContent[]) {
  const ordered: HunkContent[] = [];
  for (const block of content) {
    const above = ordered.at(-1);
    if (
      block.type === "change" &&
      above?.type === "change" &&
      above.additions > 0 &&
      block.deletions > 0
    )
      ordered[ordered.length - 1] = {
        ...above,
        deletions: above.deletions + block.deletions,
        additions: above.additions + block.additions,
      };
    else ordered.push(block);
  }
  return ordered;
}

export function linesPairedApart(hunks: readonly HunkLines[]) {
  return hunks.flatMap(({ hunkContent }) =>
    hunkContent.flatMap((block, index) => {
      const above = hunkContent[index - 1];
      if (
        block.type !== "change" ||
        block.deletions === 0 ||
        above?.type !== "change" ||
        above.deletions > 0
      )
        return [];
      return Array.from({ length: block.deletions }, (_, i) => ({
        deleted: block.deletionLineIndex + i + 1,
        added: above.additionLineIndex + i + 1,
      }));
    }),
  );
}

type DiffRow = ReturnType<typeof hunkRows>[number];

export function stepLineSelection(
  hunks: readonly HunkLines[],
  from: SelectedLineRange | null,
  step: 1 | -1,
  extend: boolean,
  split = false,
) {
  const rows = split
    ? columnRows(hunks, from?.endSide ?? from?.side, extend)
    : hunks.flatMap((hunk) => hunkRows(hunk));
  let end =
    (from === null
      ? step === 1
        ? -1
        : rows.length
      : rowIndex(rows, from.end, from.endSide ?? from.side)) + step;
  while (rows[end]?.id === "") end += step;
  const last = rows[end];
  if (last === undefined) return null;
  const cursor = rowPoint(last);
  const start =
    extend && from !== null
      ? { line: from.start, side: from.side ?? "additions" }
      : cursor;
  return {
    range: {
      start: start.line,
      side: start.side,
      end: cursor.line,
      endSide: cursor.side,
    },
    cursor: { start: cursor.line, end: cursor.line, side: cursor.side },
  };
}

export function besideLine(
  hunks: readonly HunkLines[],
  from: SelectedLineRange,
  side: SelectionSide,
): SelectedLineRange | null {
  for (const hunk of hunks) {
    const rows = hunkRows(hunk, true);
    const pair =
      rows[rowIndex(rows, from.end, from.endSide ?? from.side)]?.pair;
    if (pair === undefined) continue;
    const beside = rows.find(
      (row) => row.pair === pair && row.id.startsWith(sign(side)),
    );
    if (beside === undefined) return null;
    const { line } = rowPoint(beside);
    return { start: line, side, end: line, endSide: side };
  }
  return null;
}

function columnRows(
  hunks: readonly HunkLines[],
  side: SelectionSide = "additions",
  only: boolean,
) {
  return hunks.flatMap((hunk) => {
    const column = new Map<number, DiffRow>();
    for (const row of hunkRows(hunk, true))
      if (
        row.id === "" ||
        row.id.startsWith(sign(side)) ||
        (!only && !column.has(row.pair))
      )
        column.set(row.pair, row);
    return [...column.values()].sort((left, right) => left.pair - right.pair);
  });
}

function rowIndex(
  rows: readonly DiffRow[],
  line: number,
  side: SelectionSide = "additions",
) {
  return rows.findIndex(
    (row) => (side === "deletions" ? row.old : row.next) === line,
  );
}

function sign(side: SelectionSide) {
  return side === "deletions" ? "-" : "+";
}

function rowPoint(row: DiffRow) {
  return row.next > 0
    ? { line: row.next, side: "additions" as const }
    : { line: row.old, side: "deletions" as const };
}

export function hunkAnchorLine({ hunkContent: [first] }: HunkLines) {
  return first?.type === "context" ? first.additionLineIndex + first.lines : 0;
}

export function lineText(
  {
    additionLines,
    deletionLines,
    hunks,
    isPartial,
  }: Pick<
    FileDiffMetadata,
    "additionLines" | "deletionLines" | "hunks" | "isPartial"
  >,
  line: number,
  side: SelectionSide,
) {
  const added = side === "additions";
  const lines = added ? additionLines : deletionLines;
  if (!isPartial) return lines[line - 1] ?? "";
  for (const hunk of hunks) {
    const from = added ? hunk.additionStart : hunk.deletionStart;
    const count = added ? hunk.additionCount : hunk.deletionCount;
    if (line >= from && line < from + count)
      return (
        lines[
          line -
            from +
            (added ? hunk.additionLineIndex : hunk.deletionLineIndex)
        ] ?? ""
      );
  }
  return "";
}

export function lineAbove(
  hunks: readonly HunkLines[],
  line: string,
  split = false,
) {
  for (const hunk of hunks) {
    const rows = hunkRows(hunk, split);
    const index = rows.findIndex(({ id }) => id === line);
    if (index < 0) continue;
    const above = rows[index - 1];
    return above === undefined
      ? { line: 0, side: "additions" as const }
      : rowPoint(above);
  }
  return undefined;
}

function shownContent({ hunkContent }: HunkLines, split: boolean) {
  return split ? hunkContent : oldThenNew(hunkContent);
}

function hunkRows(hunk: HunkLines, split = false) {
  let above = 0;
  return shownContent(hunk, split).flatMap((content) => {
    const from = above;
    if (content.type === "context") {
      above += content.lines;
      return Array.from({ length: content.lines }, (_, i) => ({
        old: content.deletionLineIndex + i + 1,
        next: content.additionLineIndex + i + 1,
        id: "",
        pair: from + i,
      }));
    }
    above += Math.max(content.deletions, content.additions);
    return [
      ...Array.from({ length: content.deletions }, (_, i) => ({
        old: content.deletionLineIndex + i + 1,
        next: 0,
        id: `-${content.deletionLineIndex + i + 1}`,
        pair: from + i,
      })),
      ...Array.from({ length: content.additions }, (_, i) => ({
        old: 0,
        next: content.additionLineIndex + i + 1,
        id: `+${content.additionLineIndex + i + 1}`,
        pair: from + i,
      })),
    ];
  });
}

export function hunkLines(hunk: HunkLines) {
  return hunkRows(hunk).flatMap((row) => (row.id ? [row.id] : []));
}

export function hunkRange(
  hunk: HunkLines,
  split = false,
): SelectedLineRange | null {
  const changes = shownContent(hunk, split).flatMap((content) =>
    content.type === "change" ? [content] : [],
  );
  const first = changes[0];
  const last = changes.at(-1);
  if (!first || !last) return null;
  return {
    ...(first.deletions > 0
      ? { start: first.deletionLineIndex + 1, side: "deletions" }
      : { start: first.additionLineIndex + 1, side: "additions" }),
    ...(last.additions > (split ? last.deletions - 1 : 0)
      ? { end: last.additionLineIndex + last.additions, endSide: "additions" }
      : { end: last.deletionLineIndex + last.deletions, endSide: "deletions" }),
  };
}

export function selectedDiffLines(
  { hunks }: { readonly hunks: readonly HunkLines[] },
  range: SelectedLineRange | null,
  split = false,
) {
  if (range === null) return [];
  const side = range.side ?? "additions";
  const endSide = range.endSide ?? side;
  const start = diffPlace(hunks, range.start, side, split);
  const end = diffPlace(hunks, range.end, endSide, split);
  const forward =
    start.hunk < end.hunk || (start.hunk === end.hunk && start.row <= end.row);
  const [first, last] = forward ? [start, end] : [end, start];
  return hunks.slice(first.hunk, last.hunk + 1).flatMap((hunk, offset) =>
    hunkRows(hunk, split).flatMap((row, index) => {
      const at = split ? row.pair : index;
      return row.id === "" ||
        (split && side === endSide && !row.id.startsWith(sign(side))) ||
        (offset === 0 && at < first.row) ||
        (first.hunk + offset === last.hunk && at > last.row)
        ? []
        : [row.id];
    }),
  );
}

export function linesRange(ids: readonly string[]): SelectedLineRange | null {
  const [first] = ids;
  const last = ids.at(-1);
  if (first === undefined || last === undefined) return null;
  const line = (id: string) => Number(id.slice(1));
  const side = (id: string) =>
    id.startsWith(sign("deletions")) ? "deletions" : "additions";
  return {
    start: line(first),
    side: side(first),
    end: line(last),
    endSide: side(last),
  };
}

function diffPlace(
  hunks: readonly HunkLines[],
  line: number,
  side: SelectionSide,
  split: boolean,
) {
  const at = hunks.findIndex((hunk) => line <= lastLine(hunk, side));
  const hunk = hunks[at];
  if (hunk === undefined) return { hunk: hunks.length, row: -1 };
  const rows = hunkRows(hunk, split);
  const index = rowIndex(rows, line, side);
  return { hunk: at, row: split ? (rows[index]?.pair ?? -1) : index };
}

function lastLine({ hunkContent }: HunkLines, side: SelectionSide) {
  const last = hunkContent.at(-1);
  if (last === undefined) return 0;
  const deleted = side === "deletions";
  const length =
    last.type === "context"
      ? last.lines
      : deleted
        ? last.deletions
        : last.additions;
  return (deleted ? last.deletionLineIndex : last.additionLineIndex) + length;
}

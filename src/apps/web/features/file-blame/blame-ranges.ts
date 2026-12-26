import {
  type BlameCommit,
  type BlameRange,
  type FileBlame,
  type LineTrace,
  tracedLines,
  type UntracedFile,
} from "#contracts/file-blame/file-blame.contract.ts";

export type Blamed = Extract<FileBlame, { _tag: "Blamed" }>;

export interface LineSpan {
  readonly start: number;
  readonly end: number;
}

export interface LineBlock extends UntracedFile {
  readonly start: number;
}

export type ShownRange = Omit<BlameRange, "oid"> & {
  readonly oid: string | null | undefined;
};

export function blocksToTrace(blame: Blamed, spans: readonly LineSpan[]) {
  const blocks = new Map<string, LineBlock>();
  for (const range of blame.ranges) {
    const file = untracedFile(blame, range);
    if (file === undefined) continue;
    for (const span of spans) {
      const lines = overlap(span, spanOf(range));
      if (lines === undefined) continue;
      const shift = range.originalLine - range.start;
      for (const { start } of blocksOf({
        start: lines.start + shift,
        end: lines.end + shift,
      })) {
        const block = { ...file, start };
        blocks.set(blockKey(block), block);
      }
    }
  }
  return [...blocks.values()];
}

export function shownRanges(
  blame: Blamed,
  traces: ReadonlyMap<string, LineTrace>,
) {
  const ranges: ShownRange[] = [];
  const commits = new Map<string, BlameCommit>();
  for (const { commits: found } of [blame, ...traces.values()])
    for (const commit of found) commits.set(commit.oid, commit);
  for (const range of blame.ranges) {
    const file = untracedFile(blame, range);
    if (file === undefined) {
      addRange(ranges, range);
      continue;
    }
    const shift = range.start - range.originalLine;
    for (const block of blocksOf({
      start: range.originalLine,
      end: range.originalLine + range.count - 1,
    })) {
      const trace = traces.get(blockKey({ ...file, start: block.start }));
      if (trace === undefined)
        ranges.push({
          start: block.from + shift,
          count: block.to - block.from + 1,
          oid: undefined,
          originalLine: block.from,
        });
      for (const traced of trace?.ranges ?? []) {
        const lines = overlap(spanOf(traced), {
          start: block.from,
          end: block.to,
        });
        if (lines !== undefined)
          addRange(ranges, {
            start: lines.start + shift,
            count: lines.end - lines.start + 1,
            oid: traced.oid,
            originalLine: traced.originalLine + lines.start - traced.start,
          });
      }
    }
  }
  return { ranges, commits };
}

export function blockKey({ oid, path, start }: LineBlock) {
  return `${oid}:${start}:${path}`;
}

function untracedFile(blame: Blamed, range: BlameRange) {
  return blame.untraced.find(({ oid }) => oid === range.oid);
}

function spanOf({ start, count }: BlameRange): LineSpan {
  return { start, end: start + count - 1 };
}

function overlap(a: LineSpan, b: LineSpan): LineSpan | undefined {
  const start = Math.max(a.start, b.start);
  const end = Math.min(a.end, b.end);
  return start > end ? undefined : { start, end };
}

function blocksOf({ start, end }: LineSpan) {
  const blocks: { start: number; from: number; to: number }[] = [];
  for (
    let block = start - ((start - 1) % tracedLines);
    block <= end;
    block += tracedLines
  )
    blocks.push({
      start: block,
      from: Math.max(block, start),
      to: Math.min(block + tracedLines - 1, end),
    });
  return blocks;
}

function addRange(ranges: ShownRange[], range: BlameRange) {
  const last = ranges.at(-1);
  if (
    last?.oid === range.oid &&
    last.start + last.count === range.start &&
    last.originalLine + last.count === range.originalLine
  )
    ranges[ranges.length - 1] = { ...last, count: last.count + range.count };
  else ranges.push(range);
}

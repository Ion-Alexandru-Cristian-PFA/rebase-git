import type { ConflictExcerpt } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";

export interface ConflictBlock {
  readonly start: number;
  readonly end: number;
}

export interface ConflictText {
  readonly content: Buffer;
  readonly starts: readonly number[];
  readonly blocks: readonly ConflictBlock[];
}

const newline = 10;
const carriageReturn = 13;
const space = 32;
const open = 60;
const separator = 61;
const close = 62;
const base = 124;
const markerBytes = new Set([open, separator, close, base]);
const excerptContext = 3;

export function conflictText(
  content: Buffer,
  markerSize: number,
): ConflictText {
  const starts = lineStarts(content);
  return {
    content,
    starts,
    blocks: conflictBlocks(content, starts, markerSize),
  };
}

export function conflictExcerpts({
  content,
  starts,
  blocks,
}: ConflictText): ConflictExcerpt[] {
  const lines = starts.length - 1;
  const ranges: { from: number; to: number }[] = [];
  for (const block of blocks) {
    const above = block.start - excerptContext;
    const below = block.end + 1 + excerptContext;
    const from = above > excerptContext ? above : 0;
    const to = lines - below > excerptContext ? below : lines;
    const previous = ranges.at(-1);
    if (previous !== undefined && from <= previous.to) previous.to = to;
    else ranges.push({ from, to });
  }
  return ranges.map(({ from, to }) => ({
    line: from + 1,
    text: content.toString("utf8", starts[from], starts[to]),
  }));
}

export function replaceLines(
  content: Buffer,
  line: number,
  count: number,
  text: string,
) {
  const starts = lineStarts(content);
  const from = line - 1;
  const to = from + count;
  if (to > starts.length - 1) return null;
  return Buffer.concat([
    content.subarray(0, starts[from]),
    Buffer.from(text),
    content.subarray(starts[to]),
  ]);
}

function lineStarts(content: Buffer) {
  const starts = [0];
  let at = content.indexOf(newline);
  while (at !== -1 && at + 1 < content.length) {
    starts.push(at + 1);
    at = content.indexOf(newline, at + 1);
  }
  starts.push(content.length);
  return starts;
}

export async function conflictRegions(
  chunks: AsyncIterable<Buffer>,
  markerSize: number,
) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let regions = 0;
  const scanner = blockScanner(markerSize, () => {
    regions += 1;
  });
  const kept = markerSize + 2;
  let head: Buffer = Buffer.alloc(0);
  let line = 0;
  for await (const chunk of chunks) {
    if (chunk.includes(0) || !decodes(decoder, chunk)) return null;
    let from = 0;
    for (
      let at = chunk.indexOf(newline);
      at !== -1;
      at = chunk.indexOf(newline, from)
    ) {
      scanner.line(lineHead(head, chunk.subarray(from, at), kept), line++);
      head = Buffer.alloc(0);
      from = at + 1;
    }
    head = lineHead(head, chunk.subarray(from), kept);
  }
  if (!decodes(decoder)) return null;
  if (head.length > 0) scanner.line(head, line);
  return regions;
}

function conflictBlocks(
  content: Buffer,
  starts: readonly number[],
  size: number,
) {
  const blocks: ConflictBlock[] = [];
  const scanner = blockScanner(size, (block) => blocks.push(block));
  for (let line = 0; line + 1 < starts.length; line++)
    scanner.line(
      content.subarray(starts[line] ?? 0, starts[line + 1] ?? 0),
      line,
    );
  return blocks;
}

function blockScanner(size: number, found: (block: ConflictBlock) => void) {
  let section: "outside" | "current" | "base" | "incoming" = "outside";
  let start = 0;
  return {
    line: (bytes: Buffer, line: number) => {
      if (!markerBytes.has(bytes[0] ?? 0)) return;
      const is = (marker: number) => isMarker(bytes, marker, size);
      if (is(open)) {
        section = "current";
        start = line;
      } else if (section === "current" && is(base)) section = "base";
      else if ((section === "current" || section === "base") && is(separator))
        section = "incoming";
      else if (section === "incoming" && is(close)) {
        found({ start, end: line });
        section = "outside";
      }
    },
  };
}

function isMarker(line: Buffer, marker: number, size: number) {
  let end = line.length;
  if (end > 0 && line[end - 1] === newline) end--;
  if (end > 0 && line[end - 1] === carriageReturn) end--;
  if (end < size) return false;
  for (let index = 0; index < size; index++)
    if (line[index] !== marker) return false;
  return end === size || line[size] === space;
}

function lineHead(head: Buffer, part: Buffer, kept: number) {
  return head.length >= kept
    ? head
    : Buffer.concat([head, part.subarray(0, kept - head.length)]);
}

function decodes(decoder: TextDecoder, chunk?: Buffer) {
  try {
    decoder.decode(chunk, { stream: chunk !== undefined });
    return true;
  } catch {
    return false;
  }
}

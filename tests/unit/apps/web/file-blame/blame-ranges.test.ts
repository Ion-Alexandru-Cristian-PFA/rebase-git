import { describe, expect, it } from "vite-plus/test";
import { blameCommit, fileBlame, lineTrace } from "#tests-support/fixtures.ts";
import {
  blockKey,
  blocksToTrace,
  shownRanges,
} from "#web/features/file-blame/blame-ranges.ts";

const head = { oid: "a".repeat(40), path: "lib/app.ts" };
const old = blameCommit({ oid: "b".repeat(40) });
const merged = blameCommit({ oid: "c".repeat(40) });

const blame = fileBlame({
  ranges: [
    { start: 1, count: 150, oid: head.oid, originalLine: 1 },
    { start: 151, count: 10, oid: null, originalLine: 151 },
    { start: 161, count: 5, oid: merged.oid, originalLine: 30 },
    { start: 166, count: 100, oid: head.oid, originalLine: 151 },
  ],
  commits: [merged],
  untraced: [head],
});

describe("blame ranges", () => {
  it("traces only the blocks of the committed file behind the shown lines", () => {
    const starts = (start: number, end: number) =>
      blocksToTrace(blame, [{ start, end }]).map((block) => block.start);

    expect(starts(1, 170)).toEqual([1]);
    expect(starts(151, 165)).toEqual([]);
    expect(starts(200, 260)).toEqual([1, 201]);
  });

  it("places traced commits at the lines the edited file shows them on", () => {
    const traces = new Map([
      [
        blockKey({ ...head, start: 1 }),
        lineTrace({
          ranges: [
            { start: 1, count: 100, oid: head.oid, originalLine: 1 },
            { start: 101, count: 100, oid: old.oid, originalLine: 11 },
          ],
          commits: [blameCommit({ oid: head.oid }), old],
        }),
      ],
    ]);

    const { ranges, commits } = shownRanges(blame, traces);

    expect(ranges).toEqual([
      { start: 1, count: 100, oid: head.oid, originalLine: 1 },
      { start: 101, count: 50, oid: old.oid, originalLine: 11 },
      { start: 151, count: 10, oid: null, originalLine: 151 },
      { start: 161, count: 5, oid: merged.oid, originalLine: 30 },
      { start: 166, count: 50, oid: old.oid, originalLine: 61 },
      { start: 216, count: 50, oid: undefined, originalLine: 201 },
    ]);
    expect([...commits.keys()]).toEqual([merged.oid, head.oid, old.oid]);
  });

  it("joins a commit that continues into the next block", () => {
    const block = (start: number) =>
      [
        blockKey({ ...head, start }),
        lineTrace({
          ranges: [{ start, count: 200, oid: old.oid, originalLine: start }],
          commits: [old],
        }),
      ] as const;

    const { ranges } = shownRanges(
      {
        ...blame,
        ranges: [{ start: 1, count: 400, oid: head.oid, originalLine: 1 }],
      },
      new Map([block(1), block(201)]),
    );

    expect(ranges).toEqual([
      { start: 1, count: 400, oid: old.oid, originalLine: 1 },
    ]);
  });
});

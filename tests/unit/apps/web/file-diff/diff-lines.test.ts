import { parsePatchFiles, type SelectedLineRange } from "@pierre/diffs";
import { describe, expect, it } from "vite-plus/test";
import {
  besideLine,
  fileHunks,
  hunkLines,
  hunkRange,
  lineAbove,
  linesPairedApart,
  selectedDiffLines,
  stepLineSelection,
} from "#web/features/file-diff/diff-lines.ts";

describe("diff selection coordinates", () => {
  const diff = {
    hunks: [
      {
        hunkContent: [
          {
            type: "context" as const,
            lines: 1,
            deletionLineIndex: 4,
            additionLineIndex: 4,
          },
          {
            type: "change" as const,
            deletions: 1,
            deletionLineIndex: 5,
            additions: 1,
            additionLineIndex: 5,
          },
          {
            type: "context" as const,
            lines: 1,
            deletionLineIndex: 6,
            additionLineIndex: 6,
          },
        ],
      },
    ],
  };
  it("selects the rows between two lines, and one side of a split diff", () => {
    const deletions = { side: "deletions", start: 5, end: 7 } as const;
    expect(selectedDiffLines(diff, deletions)).toEqual(["-6", "+6"]);
    expect(selectedDiffLines(diff, deletions, true)).toEqual(["-6"]);
    expect(selectedDiffLines(diff, { start: 100, end: 1 })).toEqual([
      "-6",
      "+6",
    ]);
    expect(selectedDiffLines(diff, { start: 100, end: 200 })).toEqual([]);
    expect(
      selectedDiffLines(diff, {
        side: "deletions",
        start: 6,
        endSide: "additions",
        end: 6,
      }),
    ).toEqual(["-6", "+6"]);
  });
  it("selects the side by side rows between two lines of a split diff", () => {
    const uneven = {
      hunks: [
        {
          hunkContent: [
            {
              type: "change" as const,
              deletions: 3,
              deletionLineIndex: 0,
              additions: 2,
              additionLineIndex: 0,
            },
          ],
        },
      ],
    };
    const range = {
      side: "deletions",
      start: 1,
      endSide: "additions",
      end: 2,
    } as const;
    expect(selectedDiffLines(uneven, range)).toEqual([
      "-1",
      "-2",
      "-3",
      "+1",
      "+2",
    ]);
    expect(selectedDiffLines(uneven, range, true)).toEqual([
      "-1",
      "-2",
      "+1",
      "+2",
    ]);
  });
  it("reads a replacement as old lines, then new ones, unless it is shown side by side", () => {
    const block = (
      deletions: number,
      deletionLineIndex: number,
      additions: number,
      additionLineIndex: number,
    ) => ({
      type: "change" as const,
      deletions,
      deletionLineIndex,
      additions,
      additionLineIndex,
    });
    const hunks = [
      {
        hunkContent: [block(0, 0, 2, 0), block(1, 0, 1, 2), block(0, 1, 1, 3)],
      },
    ];
    const whole = {
      side: "deletions",
      start: 1,
      endSide: "additions",
      end: 4,
    } as const;

    expect(selectedDiffLines({ hunks }, whole)).toEqual([
      "-1",
      "+1",
      "+2",
      "+3",
      "+4",
    ]);
    expect(lineAbove(hunks, "+1")).toEqual({ line: 1, side: "deletions" });
    expect(lineAbove(hunks, "+1", true)).toEqual({
      line: 0,
      side: "additions",
    });
    expect(linesPairedApart(hunks)).toEqual([{ deleted: 1, added: 1 }]);
  });
  it("finds the line above a changed one", () => {
    expect(lineAbove(diff.hunks, "-6")).toEqual({ line: 5, side: "additions" });
    expect(lineAbove(diff.hunks, "+6")).toEqual({ line: 6, side: "deletions" });
  });
  it("selects lines within one hunk and across several hunks", () => {
    const hunks = {
      hunks: [1, 10, 20].map((from) => ({
        hunkContent: [
          {
            type: "change" as const,
            deletions: 1,
            deletionLineIndex: from,
            additions: 1,
            additionLineIndex: from,
          },
        ],
      })),
    };
    expect(
      selectedDiffLines(hunks, { side: "additions", start: 11, end: 11 }),
    ).toEqual(["+11"]);
    expect(
      selectedDiffLines(hunks, {
        side: "deletions",
        start: 2,
        endSide: "additions",
        end: 21,
      }),
    ).toEqual(["-2", "+2", "-11", "+11", "-21", "+21"]);
  });
  it("selects every changed line of a hunk and no context", () => {
    const hunk = {
      hunkContent: [
        {
          type: "change" as const,
          deletions: 1,
          deletionLineIndex: 1,
          additions: 1,
          additionLineIndex: 1,
        },
        {
          type: "context" as const,
          lines: 3,
          deletionLineIndex: 2,
          additionLineIndex: 2,
        },
        {
          type: "change" as const,
          deletions: 0,
          deletionLineIndex: 5,
          additions: 2,
          additionLineIndex: 5,
        },
      ],
    };
    expect(hunkRange(hunk)).toEqual({
      start: 2,
      side: "deletions",
      end: 7,
      endSide: "additions",
    });
    expect(hunkLines(hunk)).toEqual(["-2", "+2", "+6", "+7"]);
  });
  it("steps between changed lines, extends over context and stops at the ends", () => {
    const step = (from: SelectedLineRange | null, by: 1 | -1, extend = false) =>
      stepLineSelection(diff.hunks, from, by, extend)?.range ?? null;
    const lines = (range: SelectedLineRange | null) =>
      selectedDiffLines(diff, range);
    const first = step(null, 1);
    expect(lines(first)).toEqual(["-6"]);
    expect(lines(step(first, 1))).toEqual(["+6"]);
    expect(lines(step(first, 1, true))).toEqual(["-6", "+6"]);
    expect(step(first, -1)).toBeNull();
    expect(lines(step(null, -1))).toEqual(["+6"]);
  });
  it("steps down one side of a split diff and crosses over on request", () => {
    const { hunks } = {
      hunks: [
        {
          hunkContent: [
            {
              type: "change" as const,
              deletions: 3,
              deletionLineIndex: 0,
              additions: 2,
              additionLineIndex: 0,
            },
            {
              type: "context" as const,
              lines: 1,
              deletionLineIndex: 3,
              additionLineIndex: 2,
            },
            {
              type: "change" as const,
              deletions: 0,
              deletionLineIndex: 4,
              additions: 1,
              additionLineIndex: 3,
            },
          ],
        },
      ],
    };
    const lines = (range: SelectedLineRange | null) =>
      selectedDiffLines({ hunks }, range, true);
    const down = (from: SelectedLineRange, extend: boolean) =>
      stepLineSelection(hunks, from, 1, extend, true)?.range ?? null;
    const third = { start: 1, end: 3, side: "deletions" } as const;
    expect(lines(third)).toEqual(["-1", "-2", "-3"]);
    expect(down(third, true)).toBeNull();
    expect(lines(down(third, false))).toEqual(["+4"]);
    expect(
      lines(
        besideLine(hunks, { start: 2, end: 2, side: "deletions" }, "additions"),
      ),
    ).toEqual(["+2"]);
    expect(besideLine(hunks, third, "additions")).toBeNull();
  });
  it("numbers the hunks of a partial diff by their lines in the file", () => {
    const [metadata] = parsePatchFiles(
      "--- a/file\n+++ b/file\n@@ -8,3 +9,3 @@\n h\n-i\n+I\n j\n",
    ).flatMap(({ files }) => files);
    expect(metadata && fileHunks(metadata).flatMap(hunkLines)).toEqual([
      "-9",
      "+10",
    ]);
  });
  it("selects the changed lines between two deletion-only ends of a hunk", () => {
    const hunk = {
      hunkContent: [
        {
          type: "change" as const,
          deletions: 1,
          deletionLineIndex: 0,
          additions: 0,
          additionLineIndex: 0,
        },
        {
          type: "context" as const,
          lines: 1,
          deletionLineIndex: 1,
          additionLineIndex: 0,
        },
        {
          type: "change" as const,
          deletions: 1,
          deletionLineIndex: 2,
          additions: 1,
          additionLineIndex: 1,
        },
        {
          type: "context" as const,
          lines: 1,
          deletionLineIndex: 3,
          additionLineIndex: 2,
        },
        {
          type: "change" as const,
          deletions: 1,
          deletionLineIndex: 4,
          additions: 0,
          additionLineIndex: 3,
        },
      ],
    };
    expect(hunkLines(hunk)).toEqual(["-1", "-3", "+2", "-5"]);
  });
});

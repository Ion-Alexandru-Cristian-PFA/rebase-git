import { parsePatchFiles } from "@pierre/diffs";
import { describe, expect, it } from "vite-plus/test";
import {
  fileHunks,
  hunkLines,
  hunkRange,
  selectedDiffLines,
  stepLineSelection,
} from "#web/features/working-changes/components/diff-lines.ts";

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
  it("maps hunks and selections to source line numbers beyond collapsed context", () => {
    expect(
      selectedDiffLines(diff, { side: "deletions", start: 5, end: 7 }),
    ).toEqual(["-6"]);
    expect(
      selectedDiffLines(diff, {
        side: "deletions",
        start: 6,
        endSide: "additions",
        end: 6,
      }),
    ).toEqual(["-6", "+6"]);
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
    const step = (
      from: Parameters<typeof stepLineSelection>[1],
      by: 1 | -1,
      extend = false,
    ) => stepLineSelection(diff.hunks, from, by, extend);
    const first = step(null, 1);
    expect(first?.lines).toEqual(["-6"]);
    expect(step(first?.range ?? null, 1)?.lines).toEqual(["+6"]);
    expect(step(first?.range ?? null, 1, true)?.lines).toEqual(["-6", "+6"]);
    expect(step(first?.range ?? null, -1)).toBeNull();
    expect(step(null, -1)?.lines).toEqual(["+6"]);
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

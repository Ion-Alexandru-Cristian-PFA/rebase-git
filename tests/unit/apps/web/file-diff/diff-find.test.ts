import { parseDiffFromFile, parsePatchFiles } from "@pierre/diffs";
import { expect, it } from "vite-plus/test";
import { findChange, findInDiff } from "#web/features/file-diff/diff-find.tsx";

const patch = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -10,3 +20,3 @@
 const One = one;
-const two = 2;
+const two = One;
 end
`;

it("finds text in shown lines by file line number, whatever its case", () => {
  const file = parsePatchFiles(patch)[0]?.files[0];
  if (file === undefined) throw new Error("The patch has no file.");

  expect(findInDiff(file, "one")).toEqual([
    { side: "additions", line: 20, column: 6 },
    { side: "additions", line: 20, column: 12 },
    { side: "additions", line: 21, column: 12 },
  ]);
  expect(findInDiff(file, "= 2")).toEqual([
    { side: "deletions", line: 11, column: 10 },
  ]);
  expect(findInDiff(file, "")).toEqual([]);
});

it("finds text in the shown lines first, or in file order once every line is shown", () => {
  const lines = Array.from({ length: 40 }, (_, line) => `line ${line + 1}`);
  const contents = (changed: string) =>
    `${lines.with(19, changed).join("\n")}\n`;
  const file = parseDiffFromFile(
    { name: "a.ts", contents: contents("line 20") },
    { name: "a.ts", contents: contents("line 2 again") },
  );

  expect(findInDiff(file, "line 2", true).map(({ line }) => line)).toEqual([
    2, 20, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
  ]);
  expect(findInDiff(file, "line 2")).toEqual([
    { side: "deletions", line: 20, column: 0 },
    { side: "additions", line: 20, column: 0 },
    { side: "additions", line: 21, column: 0 },
    { side: "additions", line: 22, column: 0 },
    { side: "additions", line: 23, column: 0 },
    { side: "additions", line: 24, column: 0 },
    ...[2, 25, 26, 27, 28, 29].map((line) => ({
      side: "additions",
      line,
      column: 0,
      unchanged: true,
    })),
  ]);
});

it("finds the first changed line a history search matched, in the case it was typed", () => {
  const file = parsePatchFiles(patch)[0]?.files[0];
  if (file === undefined) throw new Error("The patch has no file.");

  expect(findChange(file, "one")).toEqual({
    hunk: 0,
    match: { side: "additions", line: 21, column: 12 },
  });
  expect(findChange(file, "Two")).toBeUndefined();
  expect(findChange(file, "end")).toBeUndefined();
});

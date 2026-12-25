import { describe, expect, it } from "vite-plus/test";
import {
  changeTree,
  changeTreeRows,
} from "#web/features/file-diff/file-tree.ts";

const files = [
  { path: "src/app/web/diff/content.tsx" },
  { path: "src/app/web/diff/hooks/use-rows.ts" },
  { path: "src/app/web/panel.tsx" },
  { path: "readme.md" },
];

const shape = (collapsed: ReadonlySet<string> = new Set()) =>
  changeTreeRows(changeTree(files, true, ""), collapsed).map(
    (row) => `${"  ".repeat(row.depth)}${row.name}${row.file ? "" : "/"}`,
  );

describe("changed file tree", () => {
  it("joins folders that only hold one folder into one row", () => {
    expect(shape()).toEqual([
      "readme.md",
      "src/app/web/",
      "  diff/",
      "    content.tsx",
      "    hooks/",
      "      use-rows.ts",
      "  panel.tsx",
    ]);
  });
  it.each([true, false])(
    "sorts by path with numbers in natural order, as a tree: %s",
    (tree) => {
      const paths = ["src/file-10.ts", "src/file-2.ts", "assets/logo.png"].map(
        (path) => ({ path }),
      );
      expect(changeTree(paths, tree, "").map(({ row }) => row.key)).toEqual([
        "assets/logo.png",
        "src/file-2.ts",
        "src/file-10.ts",
      ]);
    },
  );
  it("keeps the files of a folder together when another folder has the same number", () => {
    const paths = ["r1/c", "r01/b", "r1/a", "r1.md"].map((path) => ({ path }));
    expect(
      changeTreeRows(changeTree(paths, true, ""), new Set()).map(
        ({ key }) => key,
      ),
    ).toEqual(["r01/", "r01/b", "r1/", "r1/a", "r1/c", "r1.md"]);
  });
  it("hides the files of a joined folder when it is collapsed", () => {
    expect(shape(new Set(["src/app/web/"]))).toEqual([
      "readme.md",
      "src/app/web/",
    ]);
  });
  it("gives a joined folder every file below it", () => {
    const folder = changeTreeRows(changeTree(files, true, ""), new Set()).find(
      (row) => row.key === "src/app/web/diff/",
    );
    expect(folder?.paths).toEqual([
      "src/app/web/diff/content.tsx",
      "src/app/web/diff/hooks/use-rows.ts",
    ]);
  });
  it("gives a folder only the files the filter shows", () => {
    const [folder] = changeTreeRows(
      changeTree(files, true, "use-rows"),
      new Set(),
    );
    expect(folder?.paths).toEqual(["src/app/web/diff/hooks/use-rows.ts"]);
  });
});

import { describe, expect, it } from "vite-plus/test";
import { worktreeEntry } from "#tests-support/fixtures.ts";
import {
  pathUpdates,
  readTreePaths,
} from "#web/features/worktree-files/worktree-paths.ts";

const root = {
  entries: [worktreeEntry("src", "folder"), worktreeEntry("debug.log")],
  complete: true,
};
const noMatches: readonly string[] = [];

describe("worktree paths", () => {
  it("keeps the same lists until a listing changes what the tree shows", () => {
    const first = readTreePaths(undefined, [""], [root], noMatches);
    expect(first.paths).toEqual(["src/", "debug.log"]);

    expect(readTreePaths(first, [""], [root], noMatches)).toBe(first);
    const pending = readTreePaths(
      first,
      ["", "src"],
      [root, undefined],
      noMatches,
    );
    expect(pending.paths).toBe(first.paths);
    expect(pending.ignored).toBe(first.ignored);

    const ignored = readTreePaths(
      pending,
      ["", "src"],
      [
        {
          entries: [
            worktreeEntry("src", "folder"),
            worktreeEntry("debug.log", "file", true),
          ],
          complete: true,
        },
        undefined,
      ],
      noMatches,
    );
    expect(ignored.paths).toBe(first.paths);
    expect(ignored.ignored).toEqual(["debug.log"]);
  });

  it("removes a deleted folder once and adds new paths parents first", () => {
    expect(
      pathUpdates(
        ["src/", "src/lib/", "src/lib/a.ts", "src/b.ts", "README.md"],
        ["README.md", "docs/", "docs/guide/", "docs/guide/start.md"],
      ),
    ).toEqual([
      { type: "remove", path: "src/", recursive: true },
      { type: "add", path: "docs/" },
      { type: "add", path: "docs/guide/" },
      { type: "add", path: "docs/guide/start.md" },
    ]);
  });
});

import { expect, it } from "vite-plus/test";
import { statusCodeReader } from "#server/features/repository-worktrees/worktree-changes.ts";

it("reads the codes of entries that Git splits over several chunks", () => {
  const chunks = ["R", "  new.md", "\0?? old.md\0 M a", ".md\0?", "? b.md\0"];

  expect(chunks.flatMap(statusCodeReader())).toEqual(["R ", " M", "??"]);
});

import { expect, it } from "vite-plus/test";
import { worktreeNames } from "#web/features/worktrees/worktree-draft.ts";

it("adds parent folders only to worktrees that share a folder name", () => {
  expect([
    ...worktreeNames([
      { path: "/work/client-a/search" },
      { path: "C:\\work\\client-b\\search" },
      { path: "/work/client-a/fix" },
    ]).values(),
  ]).toEqual(["client-a/search", "client-b/search", "fix"]);
});

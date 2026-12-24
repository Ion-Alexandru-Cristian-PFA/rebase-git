import { describe, expect, it } from "vite-plus/test";
import { gitFailed } from "#server/adapters/local-git/git-commands.ts";
import { checkoutFailure } from "#server/features/repository-refs/git/checkout-repository-ref.ts";
import {
  localBranchFromFields,
  parseForEachRef,
  remoteBranchFromFields,
  remoteDefaultBranchFromFields,
  tagFromFields,
} from "#server/features/repository-refs/git/parse-for-each-ref.ts";
import { parseWorktreeList } from "#server/repository/repository-access.ts";

const commit = "a".repeat(40);

describe("git ref parsing", () => {
  it("reads tracking, worktree, and upstream details from for-each-ref records", () => {
    const stdout = lines(
      [
        "refs/heads/main",
        commit,
        "refs/remotes/origin/main",
        "behind 2",
        "/repo",
        "",
      ],
      [
        "refs/heads/feature",
        commit,
        "refs/remotes/origin/feature",
        "ahead 3, behind 1",
        "",
        "",
      ],
      [
        "refs/heads/orphan",
        commit,
        "refs/remotes/origin/orphan",
        "gone",
        "",
        "",
      ],
      ["refs/heads/local", commit, "", "", "/repo/../worktrees/local", ""],
    );

    const branches = parseForEachRef(`${stdout}\n`).map(localBranchFromFields);

    expect(branches).toEqual([
      {
        name: "main",
        target: commit,
        upstream: { ahead: 0, behind: 2, gone: false, name: "origin/main" },
        worktreePath: "/repo",
      },
      {
        name: "feature",
        target: commit,
        upstream: { ahead: 3, behind: 1, gone: false, name: "origin/feature" },
      },
      {
        name: "orphan",
        target: commit,
        upstream: { ahead: 0, behind: 0, gone: true, name: "origin/orphan" },
      },
      {
        name: "local",
        target: commit,
        worktreePath: "/repo/../worktrees/local",
      },
    ]);
  });

  it("splits remote branches on the remote name and skips symbolic refs", () => {
    const records = parseForEachRef(
      lines(
        ["refs/remotes/origin/HEAD", commit, "refs/remotes/origin/main"],
        ["refs/remotes/origin/feature/REB-1/nested", commit, ""],
        ["refs/remotes/upstream/main", commit, ""],
        ["refs/remotes/team/alice/fix/login", commit, ""],
      ),
    );

    expect(
      records.map((fields) =>
        remoteBranchFromFields(fields, ["team/al", "team/alice"]),
      ),
    ).toEqual([
      undefined,
      { name: "feature/REB-1/nested", remote: "origin", target: commit },
      { name: "main", remote: "upstream", target: commit },
      { name: "fix/login", remote: "team/alice", target: commit },
    ]);
    expect(records.map(remoteDefaultBranchFromFields)).toEqual([
      { name: "main", remote: "origin" },
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("reads worktrees from the NUL separated porcelain listing", () => {
    const stdout = [
      "worktree /repo",
      `HEAD ${commit}`,
      "branch refs/heads/main",
      "",
      "worktree /repo/.worktrees/spike",
      `HEAD ${commit}`,
      "detached",
      "",
      "worktree /media/usb/fix",
      `HEAD ${commit}`,
      "branch refs/heads/fix",
      "locked on the external drive",
      "prunable gitdir file points to non-existent location",
      "",
      "worktree /bare.git",
      "bare",
      "",
    ].join("\0");

    expect(parseWorktreeList(stdout)).toEqual([
      { head: { branch: "main", commit }, main: true, path: "/repo" },
      { head: { commit }, main: false, path: "/repo/.worktrees/spike" },
      {
        head: { branch: "fix", commit },
        main: false,
        path: "/media/usb/fix",
        locked: "on the external drive",
        missing: true,
      },
    ]);
  });

  it("uses commit targets for tags and keeps an annotated tag's own object", () => {
    const peeledCommit = "b".repeat(40);
    const records = parseForEachRef(
      lines(
        ["refs/tags/lightweight", commit, "commit", "", ""],
        ["refs/tags/annotated", commit, "tag", peeledCommit, "commit"],
        ["refs/tags/tree", commit, "tag", "c".repeat(40), "tree"],
      ),
    );

    expect(records.map(tagFromFields)).toEqual([
      { name: "lightweight", target: commit },
      { name: "annotated", target: peeledCommit, object: commit },
      undefined,
    ]);
  });

  it("maps git checkout errors to typed failures", () => {
    expect(
      checkoutFailure(
        rejectedByGit(
          "fatal: 'feature' is already checked out at '/repo/.worktrees/feature'",
        ),
        "feature",
      ),
    ).toEqual({
      _tag: "BranchCheckedOutElsewhere",
      name: "feature",
      worktreePath: "/repo/.worktrees/feature",
    });
    expect(
      checkoutFailure(
        rejectedByGit(
          "error: pathspec 'missing' did not match any file(s) known to git",
        ),
        "missing",
      ),
    ).toEqual({ _tag: "RefMissing", name: "missing" });
    for (const message of [
      "error: Your local changes to the following files would be overwritten by checkout:\n\tREADME.md",
      "error: Updating the following directories would lose untracked files in them:\n\tdir",
    ]) {
      expect(checkoutFailure(rejectedByGit(message), "main")).toMatchObject({
        _tag: "CheckoutRejected",
        reason: "LocalChanges",
      });
    }
    expect(
      checkoutFailure(
        rejectedByGit("error: you need to resolve your current index first"),
        "main",
      ),
    ).toEqual({ _tag: "CheckoutRejected", reason: "Conflicts" });
  });
});

function lines(...records: readonly (readonly string[])[]) {
  return records.map((fields) => fields.join("\0")).join("\n");
}

function rejectedByGit(detail: string) {
  return { ...gitFailed("Failed", detail), exitCode: 128 };
}

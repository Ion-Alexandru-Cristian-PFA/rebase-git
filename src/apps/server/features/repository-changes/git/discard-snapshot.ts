import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import {
  changesFailed,
  type DiscardedChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  fullListing,
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { copyIndex } from "#server/features/repository-changes/git/change-index.ts";
import {
  applyPatchFile,
  withPatch,
} from "#server/features/repository-changes/git/change-patches.ts";
import { readCheckout } from "#server/features/repository-changes/git/read-changes.ts";
import {
  changedSinceDiscard,
  planRestore,
  readWorktree,
} from "#server/features/repository-changes/git/restore-worktree.ts";

export async function snapshotChanges(
  git: GitCommandRunner,
  directory: string,
  index: string,
  {
    paths,
    conflicted,
  }: {
    readonly paths: readonly string[];
    readonly conflicted: readonly string[];
  },
) {
  const indexFile = await changeIo(async () => {
    const copy = `${index}.snapshot-${randomUUID()}`;
    await copyIndex(index, copy);
    return copy;
  });
  try {
    const update = async (
      args: readonly string[],
      lines: readonly string[],
    ) => {
      if (lines.length === 0) return;
      await runRepositoryGit(git, directory, ["update-index", "-z", ...args], {
        indexFile,
        input: `${lines.join("\0")}\0`,
      });
    };
    const tree = async () =>
      (
        await runRepositoryGit(git, directory, ["write-tree"], { indexFile })
      ).trim();
    await update(["--force-remove", "--stdin"], conflicted);
    const staged = await tree();
    const worktree = await readWorktree(git, directory, paths);
    await update(
      ["--index-info"],
      paths.flatMap((path) => {
        const entry = worktree.get(path);
        if (entry === "other" || entry === undefined) return [];
        return entry === "missing"
          ? [`0 ${"0".repeat(staged.length)}\t${path}`]
          : [`${entry.mode} ${entry.oid}\t${path}`];
      }),
    );
    return { index: staged, worktree: await tree() };
  } finally {
    await Promise.all([
      rm(indexFile, { force: true }),
      rm(`${indexFile}.lock`, { force: true }),
    ]);
  }
}

export async function restoreDiscarded(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
  { checkout, before, after, intentToAdd }: DiscardedChanges,
) {
  if ((await readCheckout(git, directory)) !== checkout)
    throw changesFailed(
      "Stale",
      `These changes were discarded on ${checkout.replace("refs/heads/", "")}. Switch back to it to undo.`,
    );
  const restore = await planRestore(
    git,
    directory,
    after.worktree,
    before.worktree,
  );
  const unrestored = await runRepositoryGit(
    git,
    directory,
    ["diff", "--cached", "--name-only", "--no-renames", "-z", before.index],
    { ...fullListing, indexFile },
  );
  await withPatch(
    git,
    directory,
    [after.index, before.index],
    unrestored.split("\0").filter(Boolean),
    async (patchFile) => {
      if (patchFile === null) return;
      await applyPatchFile(git, directory, ["--cached"], patchFile, {
        indexFile,
      }).catch((error) => {
        throw isGitFailed(error) ? changedSinceDiscard() : error;
      });
    },
  );
  await restore();
  if (intentToAdd.length > 0)
    await runRepositoryGit(
      git,
      directory,
      [
        "add",
        "--force",
        "--intent-to-add",
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
      ],
      { indexFile, input: `${intentToAdd.join("\0")}\0` },
    );
}

export async function putBack(
  git: GitCommandRunner,
  directory: string,
  before: DiscardedChanges["before"],
  capture: () => Promise<DiscardedChanges["after"]>,
) {
  try {
    const { worktree } = await capture();
    const restore = await planRestore(
      git,
      directory,
      worktree,
      before.worktree,
    );
    await restore();
  } catch {
    throw changesFailed(
      "Conflict",
      `The discard stopped halfway and Git could not put your edits back. They are saved in the Git tree ${before.worktree}.`,
    );
  }
}

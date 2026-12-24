import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import {
  changesFailed,
  type DiscardedChanges,
  type IndexEntry,
  type UndoDiscard,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import { copyIndex } from "#server/features/repository-changes/git/change-index.ts";
import {
  blockedPaths,
  changedEntries,
  mergeEntries,
  readIndexEntries,
  sameEntry,
  writeIndexEntries,
} from "#server/features/repository-changes/git/index-entries.ts";
import { readCheckout } from "#server/features/repository-changes/git/read-changes.ts";
import {
  changedSinceDiscard,
  planRestore,
  readWorktree,
} from "#server/features/repository-changes/git/restore-worktree.ts";
import {
  entryWithoutAmend,
  takenFiles,
} from "#server/features/repository-changes/git/taken-from-commit.ts";

type Discard = Pick<DiscardedChanges["left"][number], "before" | "after">;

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
  indexFile: string,
  { worktreePath: directory, amend, discarded, taken }: UndoDiscard,
) {
  const { checkout, before, after, intentToAdd } = discarded;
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
  const changed = await changedEntries(git, directory, [
    after.index,
    before.index,
  ]);
  const index = await readIndexEntries(
    git,
    directory,
    indexFile,
    before.index,
    new Map(changed.map(({ path, to }) => [path, to])),
  );
  const undo = async (current: IndexEntry, discards: readonly Discard[]) => {
    const exact = discards.find((made) => sameEntry(made.after, current));
    if (exact !== undefined) return exact.before;
    for (const { after, before } of discards) {
      const merged = await mergeEntries(git, directory, after, current, before);
      if (merged !== "conflict") return merged;
    }
    return "conflict";
  };
  const files = new Map(taken?.files.map((file) => [file.path, file]));
  const left = new Map(discarded.left.map((file) => [file.path, file]));
  const next = new Map<string, IndexEntry>();
  await mapConcurrently(changed, async ({ path, from, to }) => {
    const current = index.at(path);
    if (current === "conflict" || to === "conflict")
      throw changedSinceDiscard();
    const staged = { after: from, before: to };
    const withoutAmend = left.get(path);
    const entry = await undo(
      current,
      withoutAmend === undefined
        ? [staged]
        : amend
          ? [staged, withoutAmend]
          : [withoutAmend, staged],
    );
    if (entry === "conflict") throw changedSinceDiscard();
    if (!sameEntry(entry, current)) next.set(path, entry);
    const file = files.get(path);
    if (file === undefined || withoutAmend === undefined) return;
    const kept = await undo(
      await entryWithoutAmend(git, directory, file, current),
      [withoutAmend],
    );
    if (kept === "conflict" || sameEntry(entry, kept)) files.delete(path);
    else files.set(path, { path, after: entry, left: kept });
  });
  if (blockedPaths(index, next).length > 0) throw changedSinceDiscard();
  await writeIndexEntries(git, directory, indexFile, next);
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
  return taken === undefined ? null : takenFiles(taken, files);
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

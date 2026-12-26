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
import {
  changedSinceDiscard,
  planRestore,
  readWorktree,
} from "#server/features/repository-changes/git/restore-worktree.ts";
import { entryWithoutAmend } from "#server/features/repository-changes/git/taken-from-commit.ts";
import { readTaken, saveTaken } from "#server/repository/amend-record.ts";
import { readCheckout, readHead } from "#server/repository/read-head.ts";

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
      ["--replace", "--index-info"],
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
  { worktreePath: directory, discarded }: UndoDiscard,
) {
  const { checkout, before, after, intentToAdd } = discarded;
  if ((await readCheckout(git, directory)) !== checkout)
    throw changesFailed(
      "Stale",
      `These changes were made on ${checkout.replace("refs/heads/", "")}. Switch back to it to undo.`,
    );
  await requireKept(git, directory, [before, after]);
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
  const head = await readHead(git, directory);
  const taken = new Map(await readTaken(indexFile, head));
  const left = new Map(discarded.left.map((file) => [file.path, file]));
  const next = new Map<string, IndexEntry>();
  const undo = async (
    current: IndexEntry,
    made: Pick<DiscardedChanges["left"][number], "before" | "after">,
  ) => {
    const { after, before } = made;
    const entry = await mergeEntries(git, directory, after, current, before);
    if (entry === "conflict") throw changedSinceDiscard();
    return entry;
  };
  await mapConcurrently(changed, async ({ path, from, to }) => {
    const current = index.at(path);
    if (current === "conflict" || to === "conflict")
      throw changedSinceDiscard();
    const file = taken.get(path);
    const withoutAmend = left.get(path);
    const inAmend = { after: from, before: to };
    const entry = await undo(
      current,
      file === undefined ? (withoutAmend ?? inAmend) : inAmend,
    );
    if (!sameEntry(entry, current)) next.set(path, entry);
    if (file === undefined || withoutAmend === undefined) return;
    const kept = await undo(
      await entryWithoutAmend(git, directory, file, current),
      withoutAmend,
    );
    if (sameEntry(entry, kept)) taken.delete(path);
    else taken.set(path, { path, after: entry, left: kept });
  });
  if (blockedPaths(index, next).length > 0) throw changedSinceDiscard();
  await writeIndexEntries(git, directory, { indexFile }, next);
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
  return saveTaken(indexFile, head, taken);
}

async function requireKept(
  git: GitCommandRunner,
  directory: string,
  snapshots: readonly DiscardedChanges["before"][],
) {
  const trees = snapshots.flatMap(({ index, worktree }) => [index, worktree]);
  const types = await runRepositoryGit(
    git,
    directory,
    ["cat-file", "--batch-check=%(objecttype)"],
    { input: `${trees.join("\n")}\n` },
  );
  if (types.includes(" missing"))
    throw changesFailed(
      "Gone",
      "Git has cleaned up these changes, so they can't be restored.",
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
      `This stopped halfway and Git could not put your edits back. They are saved in the Git tree ${before.worktree}.`,
    );
  }
}

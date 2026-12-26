import { dirname } from "node:path";
import type {
  DiscardedChanges,
  IndexEntry,
  MutateChanges,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import {
  applySharedEdits,
  blockedPaths,
  type MergedEntry,
  mergeEntries,
  readIndexEntries,
  sameEntry,
  treeEntries,
  writeIndexEntries,
} from "#server/features/repository-changes/git/index-entries.ts";
import {
  dropAmendRecord,
  readTaken,
  saveTaken,
  type TakenFile,
  type TakenFiles,
} from "#server/repository/amend-record.ts";
import { readHead } from "#server/repository/read-head.ts";

export async function trackTaken(
  git: GitCommandRunner,
  command: MutateChanges,
  indexFile: string,
  {
    snapshot,
    taken,
  }: { readonly snapshot: RepositoryChanges; readonly taken: TakenFiles },
  touched: readonly string[],
): Promise<
  () => Promise<{
    readonly left: DiscardedChanges["left"];
    readonly forget: () => Promise<void>;
  }>
> {
  const directory = command.worktreePath;
  const { head } = snapshot;
  if (!command.amend || command.section !== "staged" || head === null)
    return async () => ({
      left: [],
      forget: await saveTaken(indexFile, head, taken),
    });
  const inHead = await treeEntries(git, directory, head, touched);
  const readIndex = () =>
    readIndexEntries(git, directory, indexFile, head, inHead);
  const before = await readIndex();
  return async () => {
    const after = await readIndex();
    const files = await mapConcurrently(touched, async (path) => {
      const [was, now] = [before.at(path), after.at(path)];
      if (was === "conflict" || now === "conflict" || sameEntry(was, now))
        return [];
      const file = taken.get(path);
      const wasLeft =
        file === undefined
          ? was
          : await entryWithoutAmend(git, directory, file, was);
      const committed = inHead.get(path) ?? null;
      const left =
        command.selection._tag !== "Lines" ||
        now === null ||
        sameEntry(wasLeft, committed)
          ? committed
          : await linesPutBack(git, directory, {
              committed,
              was,
              now,
              wasLeft,
              discarding: command.action === "discard",
            });
      return [{ path, after: now, left, wasLeft }];
    });
    const next = new Map(taken);
    for (const { path, after, left } of files.flat()) {
      if (sameEntry(after, left)) next.delete(path);
      else next.set(path, { path, after, left });
    }
    return {
      left: files.flat().map(({ path, left, wasLeft }) => ({
        path,
        before: wasLeft,
        after: left,
      })),
      forget: await saveTaken(indexFile, head, next),
    };
  };
}

export async function entryWithoutAmend(
  git: GitCommandRunner,
  directory: string,
  { after, left }: TakenFile,
  current: IndexEntry,
) {
  const merged = await mergeEntries(git, directory, after, current, left);
  return merged === "conflict" ? current : merged;
}

async function linesPutBack(
  git: GitCommandRunner,
  directory: string,
  {
    committed,
    was,
    now,
    wasLeft,
    discarding,
  }: Readonly<Record<"committed" | "was" | "now" | "wasLeft", IndexEntry>> & {
    readonly discarding: boolean;
  },
) {
  if (!discarding) {
    if (committed === null) return now;
    const to = await applySharedEdits(git, directory, was, committed, now);
    const left = await mergeEntries(git, directory, was, to, wasLeft, "theirs");
    return left === "conflict" ? wasLeft : left;
  }
  const merge = (base: MergedEntry, ours: MergedEntry, theirs: MergedEntry) =>
    mergeEntries(git, directory, base, ours, theirs, "ours");
  const kept = await merge(was, committed, now);
  const to = await merge(kept, now, committed);
  const left = await merge(was, to, wasLeft);
  return left === "conflict" ? now : left;
}

export async function putBackTaken(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
) {
  const head = await readHead(git, directory);
  const taken = await readTaken(indexFile, head);
  if (head !== null && taken.size > 0) {
    const index = await readIndexEntries(
      git,
      directory,
      indexFile,
      head,
      await treeEntries(git, directory, head, [...taken.keys()]),
    );
    const entries = await mapConcurrently([...taken.values()], async (file) => {
      const current = index.at(file.path);
      if (current === "conflict") return [];
      const entry = await entryWithoutAmend(git, directory, file, current);
      return sameEntry(entry, current) ? [] : [[file.path, entry] as const];
    });
    const next = new Map<string, IndexEntry>(entries.flat());
    for (const path of blockedPaths(index, next)) next.delete(path);
    await writeIndexEntries(git, directory, { indexFile }, next);
  }
  return () => dropAmendRecord(dirname(indexFile));
}

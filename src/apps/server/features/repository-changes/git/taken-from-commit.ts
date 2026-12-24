import type {
  DiscardedChanges,
  IndexEntry,
  MutateChanges,
  RepositoryChanges,
  TakenFile,
  TakenFromCommit,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import {
  blockedPaths,
  mergeEntries,
  readIndexEntries,
  sameEntry,
  treeEntries,
  writeIndexEntries,
} from "#server/features/repository-changes/git/index-entries.ts";
import {
  readCheckout,
  readHead,
} from "#server/features/repository-changes/git/read-changes.ts";

interface Taken {
  readonly taken: TakenFromCommit | null;
  readonly left: DiscardedChanges["left"];
}

export async function trackTaken(
  git: GitCommandRunner,
  command: MutateChanges,
  indexFile: string,
  {
    snapshot: { head, checkout },
    base,
  }: { readonly snapshot: RepositoryChanges; readonly base: string },
  touched: readonly string[],
): Promise<() => Promise<Taken>> {
  const directory = command.worktreePath;
  if (!command.amend || command.section !== "staged" || head === null)
    return async () => ({ taken: command.taken ?? null, left: [] });
  const [inHead, inParent] = await Promise.all([
    treeEntries(git, directory, head, touched),
    treeEntries(git, directory, base, touched),
  ]);
  const readIndex = () =>
    readIndexEntries(git, directory, indexFile, head, inHead);
  const before = await readIndex();
  return async () => {
    const after = await readIndex();
    const known = new Map(
      command.taken?.head === head && command.taken.checkout === checkout
        ? command.taken.files.map((file) => [file.path, file])
        : [],
    );
    const files = await mapConcurrently(touched, async (path) => {
      const [was, now] = [before.at(path), after.at(path)];
      if (was === "conflict" || now === "conflict" || sameEntry(was, now))
        return [];
      const record = known.get(path);
      const wasLeft =
        record === undefined
          ? was
          : await entryWithoutAmend(git, directory, record, was);
      const committed = inHead.get(path) ?? null;
      const left =
        command.selection._tag !== "Lines" || sameEntry(wasLeft, committed)
          ? committed
          : await linesPutBack(git, directory, {
              parent: inParent.get(path) ?? null,
              committed,
              was,
              now,
              wasLeft,
            });
      return [{ path, after: now, left, wasLeft }];
    });
    for (const { path, after, left } of files.flat()) {
      if (sameEntry(after, left)) known.delete(path);
      else known.set(path, { path, after, left });
    }
    return {
      taken: takenFiles({ head, checkout }, known),
      left: files.flat().map(({ path, left, wasLeft }) => ({
        path,
        before: wasLeft,
        after: left,
      })),
    };
  };
}

export function takenFiles(
  { head, checkout }: Pick<TakenFromCommit, "head" | "checkout">,
  files: ReadonlyMap<string, TakenFile>,
): TakenFromCommit | null {
  return files.size === 0
    ? null
    : { head, checkout, files: [...files.values()] };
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
    parent,
    committed,
    was,
    now,
    wasLeft,
  }: Readonly<
    Record<"parent" | "committed" | "was" | "now" | "wasLeft", IndexEntry>
  >,
) {
  const [from, to] = await Promise.all(
    [was, now].map((entry) =>
      mergeEntries(git, directory, parent, entry, committed),
    ),
  );
  const left = await mergeEntries(
    git,
    directory,
    from ?? null,
    wasLeft,
    to ?? null,
  );
  return left === "conflict" ? now : left;
}

export async function putBackTaken(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
  { head, checkout, files }: TakenFromCommit,
) {
  const [currentHead, currentCheckout] = await Promise.all([
    readHead(git, directory),
    readCheckout(git, directory),
  ]);
  if (currentHead !== head || currentCheckout !== checkout) return;
  const index = await readIndexEntries(
    git,
    directory,
    indexFile,
    head,
    await treeEntries(
      git,
      directory,
      head,
      files.map((file) => file.path),
    ),
  );
  const entries = await mapConcurrently(files, async (file) => {
    const current = index.at(file.path);
    if (current === "conflict") return [];
    const entry = await entryWithoutAmend(git, directory, file, current);
    return sameEntry(entry, current) ? [] : [[file.path, entry] as const];
  });
  const next = new Map<string, IndexEntry>(entries.flat());
  for (const path of blockedPaths(index, next)) next.delete(path);
  await writeIndexEntries(git, directory, indexFile, next);
}

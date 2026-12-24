import type {
  ChooseRename,
  ConflictRename,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { argumentGroups } from "#server/features/repository-changes/git/change-files.ts";
import { mergeEntries } from "#server/features/repository-changes/git/index-entries.ts";
import {
  type ConflictSnapshot,
  conflictFailed,
  requireConflict,
  type StageEntry,
} from "#server/features/repository-conflicts/git/conflict-files.ts";
import { fingerprint } from "#server/repository/comparison/fingerprint.ts";

type Entries = ReadonlyMap<string, readonly StageEntry[]>;
export type ConflictTrees = Readonly<
  Record<"base" | "current" | "incoming", string | null>
>;
export type RenamedPaths = Omit<ConflictRename, "revision">;

export async function findRenames(
  git: GitCommandRunner,
  directory: string,
  entries: Entries,
  trees: ConflictTrees,
): Promise<RenamedPaths[]> {
  const only = (side: StageEntry["side"]) =>
    [...entries].flatMap(([path, stages]) =>
      stages.length === 1 && stages[0]?.side === side ? [path] : [],
    );
  const [originals, current, incoming] = [
    only("base"),
    only("current"),
    only("incoming"),
  ];
  const { base } = trees;
  if (
    base === null ||
    originals.length === 0 ||
    current.length === 0 ||
    incoming.length === 0
  )
    return [];
  const [ours, theirs] = await Promise.all([
    renamedPaths(git, directory, base, trees.current, [
      ...originals,
      ...current,
    ]),
    renamedPaths(git, directory, base, trees.incoming, [
      ...originals,
      ...incoming,
    ]),
  ]);
  return originals.flatMap((from) => {
    const [mine, other] = [ours.get(from), theirs.get(from)];
    return mine === undefined || other === undefined
      ? []
      : [{ from, current: mine, incoming: other }];
  });
}

async function renamedPaths(
  git: GitCommandRunner,
  directory: string,
  base: string,
  commit: string | null,
  paths: readonly string[],
) {
  if (commit === null) return new Map<string, string>();
  const wanted = new Set(paths);
  const [only = [], ...more] = argumentGroups(paths);
  const fields = (
    await runRepositoryGit(git, directory, [
      "diff",
      "--name-status",
      "--find-renames",
      "--diff-filter=R",
      "-z",
      base,
      commit,
      "--",
      ...(more.length === 0 ? only : []),
    ])
  ).split("\0");
  const renamed = new Map<string, string>();
  for (let index = 0; index + 2 < fields.length; index += 3)
    if (
      wanted.has(fields[index + 1] ?? "") &&
      wanted.has(fields[index + 2] ?? "")
    )
      renamed.set(fields[index + 1] ?? "", fields[index + 2] ?? "");
  return renamed;
}

export function renameRevision(revisions: readonly string[]) {
  return fingerprint("rename", ...revisions);
}

export async function chooseRename(
  git: GitCommandRunner,
  { worktreePath: directory, choice, revision }: ChooseRename,
  { from, current, incoming }: RenamedPaths,
  incomingCommit: string,
) {
  const [original, mine, theirs] = await Promise.all(
    [from, current, incoming].map((path) =>
      requireConflict(git, directory, path),
    ),
  );
  if (
    original === undefined ||
    mine === undefined ||
    theirs === undefined ||
    renameRevision(
      [original, mine, theirs].map(({ file }) => file.revision),
    ) !== revision
  )
    throw conflictFailed(
      "Stale",
      "The files changed since they were loaded. Review the refreshed conflict.",
    );
  const base = original.stages[0];
  if (base === undefined) return;
  const [ours, other] = await Promise.all([
    objectAt(git, directory, "HEAD", current),
    objectAt(git, directory, incomingCommit, incoming),
  ]);
  const merged = await mergeEntries(
    git,
    directory,
    base,
    { mode: mine.stages[0]?.mode ?? base.mode, oid: ours },
    { mode: theirs.stages[0]?.mode ?? base.mode, oid: other },
  );
  const keep = async ({
    file: { path },
    stages: [stage],
  }: ConflictSnapshot) => {
    if (merged !== "conflict") {
      await runRepositoryGit(git, directory, ["add", "--", path]);
      return;
    }
    const worktree = await runRepositoryGit(
      git,
      directory,
      ["hash-object", "--", path],
      { exitCodes: [0, 128] },
    );
    const mode = stage?.mode ?? base.mode;
    await runRepositoryGit(
      git,
      directory,
      ["update-index", "-z", "--index-info"],
      {
        input: [
          `0 ${"0".repeat(base.oid.length)}\t${path}`,
          `${base.mode} ${base.oid} 1\t${path}`,
          `${mode} ${ours} 2\t${path}`,
          `${mode} ${other} 3\t${path}`,
        ]
          .map((entry) => `${entry}\0`)
          .join(""),
      },
    );
    if (worktree.trim() === stage?.oid)
      await runRepositoryGit(git, directory, [
        "checkout",
        "--merge",
        "--",
        path,
      ]);
  };
  if (choice !== "incoming") await keep(mine);
  if (choice !== "current") await keep(theirs);
  const dropped = [
    from,
    ...(choice === "current" ? [incoming] : []),
    ...(choice === "incoming" ? [current] : []),
  ];
  await runRepositoryGit(git, directory, ["rm", "--quiet", "--", ...dropped]);
}

async function objectAt(
  git: GitCommandRunner,
  directory: string,
  commit: string,
  path: string,
) {
  return (
    await runRepositoryGit(git, directory, [
      "rev-parse",
      "--verify",
      `${commit}:${path}`,
    ])
  ).trim();
}

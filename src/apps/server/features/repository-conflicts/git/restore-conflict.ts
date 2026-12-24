import type { RestoreConflict } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import type { RepositoryOperation } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  argumentGroups,
  worktreeIdentities,
} from "#server/features/repository-changes/git/change-files.ts";
import {
  conflictFailed,
  gitlink,
  parseStageEntries,
  type StageEntry,
  specialModes,
} from "#server/features/repository-conflicts/git/conflict-files.ts";
import {
  type ConflictTrees,
  findRenames,
} from "#server/features/repository-conflicts/git/conflict-renames.ts";
import { fingerprint } from "#server/repository/comparison/fingerprint.ts";

interface Restorable {
  readonly path: string;
  readonly paths: readonly string[];
  readonly revision: string;
}

const restorablePhases: ReadonlySet<RepositoryOperation["phase"]> = new Set([
  "conflicts",
  "ready",
  "empty",
]);

export async function readResolvedConflicts(
  git: GitCommandRunner,
  directory: string,
  { phase, unresolvedPaths }: RepositoryOperation,
  trees: ConflictTrees,
) {
  const entries = restorablePhases.has(phase)
    ? parseStageEntries(
        await runRepositoryGit(git, directory, [
          "ls-files",
          "--resolve-undo",
          "-z",
        ]),
      )
    : new Map<string, StageEntry[]>();
  for (const path of unresolvedPaths) entries.delete(path);
  if (entries.size === 0) return { entries, resolved: [] };
  const renames = await findRenames(git, directory, entries, trees);
  const renamed = new Set(
    renames.flatMap(({ from, current, incoming }) => [from, current, incoming]),
  );
  const groups = [
    ...renames.map(({ from, current, incoming }) => [from, current, incoming]),
    ...[...entries.keys()]
      .filter(
        (path) => !renamed.has(path) && (entries.get(path)?.length ?? 0) > 1,
      )
      .map((path) => [path]),
  ];
  const revisions = await readRevisions(git, directory, [...entries.keys()]);
  const resolved = groups
    .map(
      (paths): Restorable => ({
        path: paths[0] ?? "",
        paths,
        revision: fingerprint(
          ...paths.flatMap((path) => [
            path,
            JSON.stringify(entries.get(path)),
            revisions.get(path) ?? "",
          ]),
        ),
      }),
    )
    .sort((left, right) => (left.path < right.path ? -1 : 1));
  return { entries, resolved };
}

async function readRevisions(
  git: GitCommandRunner,
  directory: string,
  paths: readonly string[],
) {
  const [index, identities] = await Promise.all([
    Promise.all(
      argumentGroups(paths).map((group) =>
        runRepositoryGit(git, directory, [
          "ls-files",
          "--stage",
          "-z",
          "--",
          ...group,
        ]),
      ),
    ),
    worktreeIdentities(directory, paths),
  ]);
  const staged = new Map(
    index
      .flatMap((output) => output.split("\0"))
      .filter(Boolean)
      .map((record) => {
        const tab = record.indexOf("\t");
        return [record.slice(tab + 1), record.slice(0, tab)] as const;
      }),
  );
  return new Map(
    paths.map((path, at) => [path, `${staged.get(path)}:${identities[at]}`]),
  );
}

export async function restoreConflict(
  git: GitCommandRunner,
  { worktreePath: directory, path, revision }: RestoreConflict,
  { entries, resolved }: Awaited<ReturnType<typeof readResolvedConflicts>>,
) {
  const found = resolved.find((candidate) => candidate.path === path);
  if (found === undefined)
    throw conflictFailed("Missing", "This conflict can't be restored anymore.");
  if (found.revision !== revision)
    throw conflictFailed(
      "Stale",
      "The file changed since it was loaded. Review it, then try again.",
    );
  await runRepositoryGit(git, directory, [
    "update-index",
    "--unresolve",
    "--",
    ...found.paths,
  ]);
  for (const restored of found.paths) {
    const side = worktreeSide(entries.get(restored) ?? []);
    if (side !== undefined)
      await runRepositoryGit(git, directory, [
        "checkout",
        side,
        "--",
        restored,
      ]);
  }
}

function worktreeSide(stages: readonly StageEntry[]) {
  const [current, incoming] = (["current", "incoming"] as const).map((side) =>
    stages.find((stage) => stage.side === side),
  );
  const present = current ?? incoming;
  if (present === undefined || present.mode === gitlink) return undefined;
  if (
    current !== undefined &&
    incoming !== undefined &&
    !specialModes.has(current.mode) &&
    !specialModes.has(incoming.mode)
  )
    return "--merge";
  return current === undefined ? "--theirs" : "--ours";
}

import type {
  ConflictList,
  ConflictSides,
  SideLabel,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import type { RepositoryOperation } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  readConflictFiles,
  readUnmergedEntries,
  type StageEntry,
} from "#server/features/repository-conflicts/git/conflict-files.ts";
import {
  type ConflictTrees,
  findRenames,
  renameRevision,
} from "#server/features/repository-conflicts/git/conflict-renames.ts";
import { readResolvedConflicts } from "#server/features/repository-conflicts/git/restore-conflict.ts";
import { readSubject } from "#server/repository/operation-names.ts";
import type { RepositoryCoordination } from "#server/repository/repository-coordination.ts";

type Unmerged = ReadonlyMap<string, readonly StageEntry[]>;

export async function readConflictList(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  directory: string,
) {
  const [{ operation, trees }, unmerged] = await Promise.all([
    readConflictOrigin(git, coordination, directory),
    readUnmergedEntries(git, directory),
  ]);
  const [sides, files, renames, { resolved }] = await Promise.all([
    readConflictSides(git, directory, operation, trees, unmerged),
    readConflictFiles(git, directory, unmerged),
    findRenames(git, directory, unmerged, trees),
    readResolvedConflicts(git, directory, operation, trees),
  ]);
  const revisions = new Map(files.map((file) => [file.path, file.revision]));
  return {
    sides,
    files,
    renames: renames.map((rename) => ({
      ...rename,
      revision: renameRevision(
        [rename.from, rename.current, rename.incoming].map(
          (path) => revisions.get(path) ?? "",
        ),
      ),
    })),
    resolved: resolved.map(({ path, revision }) => ({ path, revision })),
  } satisfies ConflictList;
}

export async function readConflictOrigin(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  directory: string,
) {
  const operation = await coordination.operation(directory);
  const [current, incoming] = await Promise.all([
    resolveCommit(git, directory, "HEAD"),
    operation.commit === null
      ? null
      : resolveCommit(git, directory, operation.commit),
  ]);
  const [base, parent] = await Promise.all([
    baseCommit(git, directory, operation.kind, incoming),
    operation.kind === "revert" ? onlyParent(git, directory, incoming) : null,
  ]);
  return {
    operation,
    trees: {
      base,
      current,
      incoming: operation.kind === "revert" ? parent : incoming,
    } satisfies ConflictTrees,
  };
}

async function onlyParent(
  git: GitCommandRunner,
  directory: string,
  commit: string | null,
) {
  if (commit === null) return null;
  const [parent, second] = await Promise.all([
    resolveCommit(git, directory, `${commit}^1`),
    resolveCommit(git, directory, `${commit}^2`),
  ]);
  return second === null ? parent : null;
}

async function readConflictSides(
  git: GitCommandRunner,
  directory: string,
  operation: RepositoryOperation,
  { base, current: head }: ConflictTrees,
  unmerged: Unmerged,
) {
  const [current, incoming] = await Promise.all([
    currentSide(git, directory, operation, head),
    incomingSide(git, directory, operation, unmerged),
  ]);
  return { base, current, incoming } satisfies ConflictSides;
}

async function currentSide(
  git: GitCommandRunner,
  directory: string,
  { kind, branch, onto }: RepositoryOperation,
  head: string | null,
): Promise<SideLabel> {
  if (kind === "rebase" && onto !== null) {
    const replayed = await runRepositoryGit(git, directory, [
      "rev-list",
      "--count",
      `${onto.commit}..HEAD`,
    ]);
    return { _tag: "Branch", name: onto.name, replayed: Number(replayed) };
  }
  if (kind !== "rebase" && branch !== null)
    return { _tag: "Branch", name: branch, replayed: 0 };
  if (head === null) return { _tag: "Unknown" };
  const subject = await readSubject(git, directory, head);
  return { _tag: "Commit", subject: subject ?? head.slice(0, 8) };
}

async function incomingSide(
  git: GitCommandRunner,
  directory: string,
  { kind, commit, subject, mergedBranch }: RepositoryOperation,
  unmerged: Unmerged,
): Promise<SideLabel> {
  if (mergedBranch !== null)
    return { _tag: "Branch", name: mergedBranch, replayed: 0 };
  if (commit !== null)
    return {
      _tag: kind === "revert" ? "Revert" : "Commit",
      subject: subject ?? commit.slice(0, 8),
    };
  return kind === "idle" && (await fromStash(git, directory, unmerged))
    ? { _tag: "Stash" }
    : { _tag: "Unknown" };
}

async function fromStash(
  git: GitCommandRunner,
  directory: string,
  unmerged: Unmerged,
) {
  const [applied] = [...unmerged].flatMap(([path, stages]) =>
    stages.flatMap(({ side, oid }) =>
      side === "incoming" && !path.includes("\n") ? [{ path, oid }] : [],
    ),
  );
  if (applied === undefined) return false;
  const stashes = (
    await runRepositoryGit(git, directory, ["stash", "list", "--format=%H"])
  )
    .split("\n")
    .filter(Boolean);
  if (stashes.length === 0) return false;
  const found = await runRepositoryGit(
    git,
    directory,
    ["cat-file", "--batch-check=%(objectname)"],
    { input: stashes.map((stash) => `${stash}:${applied.path}\n`).join("") },
  );
  return found.split("\n").includes(applied.oid);
}

async function baseCommit(
  git: GitCommandRunner,
  directory: string,
  kind: RepositoryOperation["kind"],
  incoming: string | null,
) {
  if (incoming === null) return null;
  if (kind === "merge" || kind === "squash")
    return firstLine(
      await runRepositoryGit(git, directory, ["merge-base", "HEAD", incoming], {
        exitCodes: [0, 1],
      }),
    );
  if (kind === "revert") return incoming;
  if (kind === "rebase" || kind === "cherry-pick")
    return resolveCommit(git, directory, `${incoming}^`);
  return null;
}

async function resolveCommit(
  git: GitCommandRunner,
  directory: string,
  rev: string,
) {
  return firstLine(
    await runRepositoryGit(
      git,
      directory,
      ["rev-parse", "--verify", "--quiet", rev],
      { exitCodes: [0, 1] },
    ),
  );
}

function firstLine(text: string) {
  return text.split("\n")[0]?.trim() || null;
}

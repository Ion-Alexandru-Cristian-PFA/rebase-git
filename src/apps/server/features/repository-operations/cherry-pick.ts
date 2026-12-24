import type {
  StartCherryPick,
  StartOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  filesOfCommits,
  requireIgnoredFilesKept,
} from "#server/features/repository-operations/ignored-files.ts";
import {
  commitLines,
  exitCodeOf,
  hasStagedChanges,
  headMoved,
  operationError,
  readCommit,
  requireLanded,
  runChange,
  started,
} from "#server/features/repository-operations/operation-outcome.ts";
import { sequenceInput } from "#server/features/repository-operations/staged-sequence.ts";
import type { RepositoryCoordination } from "#server/repository/repository-coordination.ts";

export async function startCherryPick(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  { worktreePath: directory, expectedHead }: StartOperation,
  { commits, mainline, result }: StartCherryPick,
) {
  const [head, parentCounts, staged] = await Promise.all([
    readCommit(git, directory, "HEAD"),
    readParentCounts(git, directory, commits),
    result === "stage" && hasStagedChanges(git, directory),
  ]);
  if (head !== expectedHead)
    throw operationError("Stale", "HEAD moved. Try again.");
  const merges = parentCounts.filter((count) => count > 1);
  if (merges.length > 1)
    throw operationError(
      "Incompatible",
      "Cherry-pick one merge commit at a time.",
    );
  if (merges.length === 1 && mainline === null)
    throw operationError(
      "Incompatible",
      "Choose a parent for the merge commit.",
    );
  if (
    mainline !== null &&
    mainline > 1 &&
    parentCounts.some((count) => mainline > count)
  )
    throw operationError(
      "Incompatible",
      `A selected commit has no parent ${mainline}.`,
    );
  if (staged)
    throw operationError(
      "Incompatible",
      "Commit or unstage the staged changes first.",
    );
  await requireIgnoredFilesKept(
    git,
    directory,
    await filesOfCommits(git, directory, commits, "apply"),
  );
  const exit = await runChange(git, {
    directory,
    arguments: [
      "cherry-pick",
      ...(result === "stage" ? ["--no-commit"] : []),
      ...(mainline === null ? [] : ["-m", String(mainline)]),
      "--stdin",
    ],
    input: sequenceInput(commits, result === "stage"),
  });
  const state = await coordination.operation(directory);
  if (exitCodeOf(exit) !== 0 && state.kind === "cherry-pick")
    return started("Stopped", state);
  await requireLanded(
    exit,
    result === "stage"
      ? () => hasStagedChanges(git, directory)
      : () => headMoved(git, directory, expectedHead),
  );
  return started(result === "stage" ? "Staged" : "Committed", state);
}

export async function readParentCounts(
  git: GitCommandRunner,
  directory: string,
  commits: readonly string[],
) {
  let output: string;
  try {
    output = await runRepositoryGit(
      git,
      directory,
      ["rev-list", "--no-walk=unsorted", "--parents", "--stdin"],
      { input: commitLines(commits) },
    );
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    throw operationError(
      "Incompatible",
      "A selected commit is not in this repository.",
    );
  }
  return output
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split(" ").length - 1);
}

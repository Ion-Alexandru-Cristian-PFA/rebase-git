import type {
  StartCherryPick,
  StartOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  exitCodeOf,
  hasStagedChanges,
  headMoved,
  operationError,
  readCommit,
  readParents,
  requireLanded,
  runChange,
  started,
} from "#server/features/repository-operations/operation-outcome.ts";
import { sequenceInput } from "#server/features/repository-operations/staged-sequence.ts";
import {
  filesOfCommits,
  requireUntrackedFilesKept,
} from "#server/features/repository-operations/untracked-files.ts";
import type { RepositoryCoordination } from "#server/repository/repository-coordination.ts";

export async function startCherryPick(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  { worktreePath: directory, expectedHead }: StartOperation,
  { commits, mainline, result }: StartCherryPick,
) {
  const [head, selected, staged] = await Promise.all([
    readCommit(git, directory, "HEAD"),
    readParents(git, directory, commits),
    result === "stage" && hasStagedChanges(git, directory),
  ]);
  if (head !== expectedHead)
    throw operationError("Stale", "HEAD moved. Try again.");
  const parentCounts = selected.map((parents) => parents.length - 1);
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
  await requireUntrackedFilesKept(
    git,
    directory,
    await filesOfCommits(git, directory, {
      commits: selected,
      mainline,
      direction: "apply",
    }),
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

import type {
  MovedHead,
  UndoMove,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import {
  hasStagedChanges,
  operationError,
  readCommit,
  requireLanded,
  runChange,
} from "#server/features/repository-operations/operation-outcome.ts";

export async function readCheckedOut(git: GitCommandRunner, directory: string) {
  const [commit = "", ref = ""] = (
    await runRepositoryGit(git, directory, [
      "rev-parse",
      "HEAD",
      "--symbolic-full-name",
      "HEAD",
    ])
  ).split("\n");
  return {
    commit,
    branch: ref.startsWith("refs/heads/")
      ? ref.slice("refs/heads/".length)
      : null,
  };
}

export async function movedFrom(
  git: GitCommandRunner,
  directory: string,
  from: string,
): Promise<{ readonly moved?: MovedHead }> {
  const { commit, branch } = await readCheckedOut(git, directory);
  return commit === from ? {} : { moved: { branch, from, to: commit } };
}

export async function undoMove(
  git: GitCommandRunner,
  { worktreePath: directory, branch, from, to, mode }: UndoMove,
) {
  const head = await readCheckedOut(git, directory);
  if (branch !== null && head.branch !== branch)
    throw operationError(
      "Incompatible",
      `Switch to ${branch} first. Nothing changed.`,
    );
  if (head.commit !== to || head.branch !== branch)
    throw operationError(
      "Stale",
      `${branch ?? "HEAD"} moved since. Nothing changed.`,
    );
  if (mode === "mixed" && (await hasStagedChanges(git, directory)))
    throw operationError(
      "Incompatible",
      "Commit or unstage the staged changes first.",
    );
  const { onUpstream } = await leavingCommits(git, directory, head, from);
  const exit = await runChange(git, {
    directory,
    arguments:
      mode === "hard"
        ? [
            "checkout",
            "--quiet",
            "--no-overwrite-ignore",
            ...(branch === null ? ["--detach"] : ["--no-track", "-B", branch]),
            from,
          ]
        : ["reset", `--${mode}`, "--quiet", from],
    environment: { GIT_REFLOG_ACTION: `reset: moving to ${from}` },
  });
  await requireLanded(
    exit,
    async () => (await readCommit(git, directory, "HEAD")) === from,
  );
  return { onUpstream };
}

export async function leavingCommits(
  git: GitCommandRunner,
  directory: string,
  { commit, branch }: Awaited<ReturnType<typeof readCheckedOut>>,
  target: string,
) {
  const count = async (...excluded: readonly string[]) =>
    Number(
      await runRepositoryGit(
        git,
        directory,
        ["rev-list", "--count", commit, "--not", target, ...excluded],
        { timeoutMilliseconds: worktreeTimeoutMilliseconds },
      ),
    );
  const upstream =
    branch === null ? "" : await readCommit(git, directory, "@{upstream}");
  const [leaving, beyondUpstream, onlyHere] = await Promise.all([
    count(),
    upstream === "" ? undefined : count(upstream),
    count(
      ...(branch === null ? [] : [`--exclude=${branch}`]),
      "--branches",
      "--remotes",
      "--tags",
    ),
  ]);
  return {
    onlyHere,
    onUpstream: beyondUpstream === undefined ? 0 : leaving - beyondUpstream,
  };
}

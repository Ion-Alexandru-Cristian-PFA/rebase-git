import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type {
  OperationFailure,
  OperationStarted,
  RepositoryOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import { uninterruptible } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommand,
  type GitCommandOutput,
  type GitCommandRunner,
  type GitFailed,
  isGitFailed,
  runRepositoryGit,
  runRepositoryGitOutput,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import { rejectionFromGit } from "#server/repository/git-rejection.ts";

export function started(
  outcome: OperationStarted["outcome"],
  operation: RepositoryOperation,
): OperationStarted {
  return { outcome, operation };
}

export async function readCommit(
  git: GitCommandRunner,
  directory: string,
  rev: string,
) {
  return (
    await runRepositoryGit(
      git,
      directory,
      [
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        `${rev}^{commit}`,
      ],
      { exitCodes: [0, 1] },
    )
  ).trim();
}

export type CommitParents = readonly [
  commit: string,
  ...parents: readonly string[],
];

export async function readParents(
  git: GitCommandRunner,
  directory: string,
  commits: readonly string[],
): Promise<readonly CommitParents[]> {
  if (commits.length === 0) return [];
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
    .map((line) => {
      const [commit = "", ...parents] = line.split(" ");
      return [commit, ...parents];
    });
}

export function isGitLocked(detail: string) {
  return /\.lock['\s:]|another git process/i.test(detail);
}

export function autostashConflict(exit: GitExit | undefined) {
  const text =
    exit === undefined
      ? ""
      : exit._tag === "Success"
        ? `${exit.output.stderr}${exit.output.stdout}`
        : exit.failure.detail;
  return /resulted in conflicts|safe in the stash/.test(text)
    ? text
    : undefined;
}

export function requireGitSuccess(output: GitCommandOutput) {
  if (output.exitCode === 0) return;
  const detail =
    output.stderr ||
    output.stdout ||
    "Git rejected the action. Check the worktree and configured hooks.";
  if (isGitLocked(detail)) throw repositoryRejected("Busy", detail);
  const rejection = rejectionFromGit(detail);
  if (rejection.reason !== "GitFailed") throw rejection;
  if (/would be overwritten by (?:merge|checkout)/i.test(detail))
    throw {
      ...operationError("WouldOverwrite", detail),
      paths: overwrittenPaths(detail),
    };
  throw operationError(
    /hook|pre-commit|commit-msg|pre-rebase|not committing merge/i.test(detail)
      ? "HookFailed"
      : "GitRejected",
    detail,
  );
}

export function overwrittenPaths(detail: string) {
  return detail
    .split("\n")
    .filter((line) => line.startsWith("\t"))
    .map((line) => line.trim())
    .filter((path) => path.length > 0)
    .slice(0, 100);
}

export type GitExit =
  | { readonly _tag: "Success"; readonly output: GitCommandOutput }
  | { readonly _tag: "Failure"; readonly failure: GitFailed };

export async function runChange(
  git: GitCommandRunner,
  command: Pick<
    GitCommand,
    "arguments" | "directory" | "environment" | "globalArguments" | "input"
  >,
): Promise<GitExit> {
  try {
    return {
      _tag: "Success",
      output: await uninterruptible(() =>
        git.run({
          ...command,
          timeoutMilliseconds: worktreeTimeoutMilliseconds,
        }),
      ),
    };
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    return { _tag: "Failure", failure: error };
  }
}

export function runMerge(
  git: GitCommandRunner,
  directory: string,
  head: string,
  args: readonly string[],
): Promise<GitExit> {
  return uninterruptible(async () => {
    const exit = await runChange(git, {
      directory,
      arguments: ["merge", ...args],
    });
    if (exit._tag === "Success" && exit.output.exitCode === 0) {
      const lost = /cannot store ([0-9a-f]{40,64})/.exec(exit.output.stderr);
      if (lost?.[1]) await requireStashed(git, directory, lost[1]);
      return exit;
    }
    const [current, merging, autostash] = await Promise.all(
      ["HEAD", "MERGE_HEAD", "MERGE_AUTOSTASH"].map((rev) =>
        readCommit(git, directory, rev),
      ),
    );
    const landed = current !== head;
    const stranded = autostash !== "" && merging === "";
    if (!landed && !stranded) return exit;
    const quit = await runChange(git, {
      directory,
      arguments: ["merge", "--quit"],
    });
    if (autostash) await requireStashed(git, directory, autostash);
    const kept = quit._tag === "Success" ? quit.output.stderr : "";
    if (exit._tag === "Success") {
      const stderr = `${exit.output.stderr}\n${kept}`.trim();
      return { _tag: "Success", output: { ...exit.output, stderr } };
    }
    const detail = `${exit.failure.detail}\n${kept}`.trim();
    return { _tag: "Failure", failure: { ...exit.failure, detail } };
  });
}

async function requireStashed(
  git: GitCommandRunner,
  directory: string,
  autostash: string,
) {
  const stashes = await runRepositoryGit(git, directory, [
    "stash",
    "list",
    "--no-show-signature",
    "--format=%H",
  ]).catch(() => "");
  if (!stashes.split("\n").includes(autostash))
    throw repositoryRejected(
      "GitFailed",
      `Git could not stash your local edits. Run "git stash apply ${autostash}" to get them back. If a file is in the way, commit or stash it first.`,
    );
}

export function exitCodeOf(exit: GitExit) {
  return exit._tag === "Success" ? exit.output.exitCode : undefined;
}

export async function requireLanded(
  exit: GitExit,
  landed: () => Promise<boolean>,
) {
  if (exit._tag === "Success") return requireGitSuccess(exit.output);
  if (!(await landed())) throw exit.failure;
}

export async function headMoved(
  git: GitCommandRunner,
  directory: string,
  from: string,
) {
  return (await readCommit(git, directory, "HEAD")) !== from;
}

export async function hasStagedChanges(
  git: GitCommandRunner,
  directory: string,
) {
  const { exitCode } = await runRepositoryGitOutput(
    git,
    directory,
    ["diff", "--cached", "--ignore-submodules=none", "--quiet"],
    { exitCodes: [0, 1] },
  );
  return exitCode === 1;
}

export async function readIndexTree(git: GitCommandRunner, directory: string) {
  return (
    await runRepositoryGit(git, directory, ["write-tree"], {
      exitCodes: [0, 128],
    })
  ).trim();
}

export function commitLines(commits: readonly string[]) {
  return `${commits.join("\n")}\n`;
}

export function operationError(
  reason: OperationFailure["reason"],
  detail: string,
): OperationFailure {
  return { _tag: "OperationFailed", reason, detail: detail.slice(0, 2048) };
}

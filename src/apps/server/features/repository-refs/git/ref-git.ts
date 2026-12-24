import {
  fullListing,
  type GitCommandRunner,
  type GitFailed,
  isGitFailed,
  isGitRejection,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";

export const refCommand = {
  literalPathspecs: false,
  timeoutMilliseconds: 30_000,
};

export async function requireValidRefName(
  git: GitCommandRunner,
  directory: string,
  fullRef: string,
  invalid: unknown,
) {
  try {
    await runRepositoryGit(
      git,
      directory,
      ["check-ref-format", fullRef],
      refCommand,
    );
  } catch (error) {
    throw isGitRejected(error) ? invalid : error;
  }
}

export async function readRefTarget(
  git: GitCommandRunner,
  directory: string,
  revision: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    ["rev-parse", "--verify", "--quiet", revision],
    { ...refCommand, exitCodes: [0, 1] },
  );
  return output.trim() || undefined;
}

export type RefTargets = ReadonlyMap<string, string>;

export async function readRefTargets(
  git: GitCommandRunner,
  directory: string,
  patterns: readonly string[] = ["refs/heads", "refs/remotes", "refs/tags"],
): Promise<RefTargets> {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "for-each-ref",
      "--format=%(refname)%00%(objectname)%00%(symref)",
      ...patterns,
    ],
    { ...refCommand, ...fullListing },
  );
  return new Map(
    output
      .split("\n")
      .map((line) => line.split("\0"))
      .filter(([ref = "", , symref = ""]) => ref !== "" && symref === "")
      .map(([ref = "", target = ""]) => [ref, target]),
  );
}

export function isGitRejected(error: unknown): error is GitFailed {
  return isGitFailed(error) && isGitRejection(error);
}

import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";

export async function readHead(git: GitCommandRunner, directory: string) {
  const head = await runRepositoryGit(
    git,
    directory,
    ["rev-parse", "--verify", "--quiet", "HEAD"],
    { exitCodes: [0, 1] },
  );
  return head.trim() || null;
}

export async function readCheckout(git: GitCommandRunner, directory: string) {
  const branch = await runRepositoryGit(
    git,
    directory,
    ["symbolic-ref", "--quiet", "HEAD"],
    { exitCodes: [0, 1] },
  );
  return (
    branch || (await runRepositoryGit(git, directory, ["rev-parse", "HEAD"]))
  ).trim();
}

export async function readHeadAndIndexPath(
  git: GitCommandRunner,
  directory: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "index",
      "--verify",
      "--quiet",
      "HEAD",
    ],
    { exitCodes: [0, 1] },
  );
  const [indexPath, head] = output.split("\n");
  if (!indexPath) throw repositoryRejected("GitFailed", "Could not read HEAD.");
  return { indexPath, head: head?.trim() || null };
}

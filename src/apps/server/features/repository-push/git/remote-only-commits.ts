import type {
  ReadRemoteOnlyCommits,
  RemoteOnlyCommits,
} from "#contracts/repository-push/repository-push.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";

const listedCommits = 20;
const earlierTips = 1_000;

export async function readRemoteOnlyCommits(
  git: GitCommandRunner,
  { worktreePath, branch, tip, remoteOid }: ReadRemoteOnlyCommits,
): Promise<RemoteOnlyCommits> {
  const [log, leftByBranch] = await Promise.all([
    runRepositoryGit(git, worktreePath, [
      "log",
      "-z",
      "--format=%H%x1f%an%x1f%s",
      `--max-count=${listedCommits}`,
      remoteOid,
      "--not",
      tip,
      "--",
    ]),
    wasInBranch(git, worktreePath, branch, remoteOid),
  ]);
  const commits = log
    .split("\0")
    .filter((line) => line !== "")
    .map((line) => {
      const [oid = "", author = "", ...subject] = line.split("\x1f");
      return {
        oid,
        author: author.slice(0, 256),
        subject: subject.join("\x1f").slice(0, 512),
      };
    });
  return { commits, leftByBranch };
}

async function wasInBranch(
  git: GitCommandRunner,
  directory: string,
  branch: string,
  commit: string,
) {
  const reflog = await runRepositoryGit(
    git,
    directory,
    [
      "reflog",
      "show",
      "--format=%H",
      `--max-count=${earlierTips}`,
      `refs/heads/${branch}`,
      "--",
    ],
    { exitCodes: [0, 128] },
  );
  const tips = [...new Set(reflog.split("\n").filter((oid) => oid !== ""))];
  if (tips.length === 0) return false;
  const missing = await runRepositoryGit(
    git,
    directory,
    ["rev-list", "--max-count=1", "--ignore-missing", "--stdin"],
    { input: [commit, ...tips.map((oid) => `^${oid}`), ""].join("\n") },
  );
  return missing.trim() === "";
}

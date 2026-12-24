import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { isMissingPath } from "#server/error-inspection.ts";

const batchSize = 16;

export async function inspect(
  git: GitCommandRunner,
  worktreePath: string,
  args: readonly string[],
  options?: Parameters<typeof runRepositoryGit>[3],
) {
  try {
    return await runRepositoryGit(git, worktreePath, args, options);
  } catch (error) {
    throw isGitFailed(error) ? inspectionFailed(error.detail) : error;
  }
}

export async function inBatches<Result>(
  paths: readonly string[],
  read: (path: string) => Promise<Result>,
) {
  const results: Result[] = [];
  for (let start = 0; start < paths.length; start += batchSize)
    results.push(
      ...(await Promise.all(paths.slice(start, start + batchSize).map(read))),
    );
  return results;
}

export async function operationFileStamp(directory: string, name: string) {
  const info = await unlessMissing(
    lstat(join(directory, name), { bigint: true }),
    `Could not inspect Git metadata: ${name}.`,
  );
  return info === null
    ? null
    : `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
}

export async function unlessMissing<T>(read: Promise<T>, detail: string) {
  try {
    return await read;
  } catch (error) {
    if (isMissingPath(error)) return null;
    throw inspectionFailed(detail);
  }
}

export function inspectionFailed(detail: string) {
  return repositoryRejected("GitFailed", detail);
}

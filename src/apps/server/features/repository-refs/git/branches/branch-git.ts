import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  BranchUpstreamTarget,
  RepositoryBranchesOperationFailure,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import type {
  LocalBranch,
  RepositoryWorktree,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  isGitRejection,
  readGitCommonDirectory,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { branchWriteFailed } from "#server/features/repository-refs/git/branches/branch-failures.ts";
import {
  localBranchFormat,
  localBranchFromFields,
  parseForEachRef,
} from "#server/features/repository-refs/git/parse-for-each-ref.ts";
import {
  readRefTarget,
  refCommand,
  requireValidRefName,
} from "#server/features/repository-refs/git/ref-git.ts";
import { canonicalizePath } from "#server/repository/repository-access.ts";

const operationBranchFiles = [
  "rebase-merge/head-name",
  "rebase-merge/update-refs",
  "rebase-apply/head-name",
  "BISECT_START",
];

export function branchRef(name: string) {
  return `refs/heads/${name}`;
}

export async function requireValidBranchName(
  git: GitCommandRunner,
  directory: string,
  name: string,
) {
  const invalid: RepositoryBranchesOperationFailure = {
    _tag: "InvalidBranchName",
    name,
  };
  if (name.startsWith("-") || name === "HEAD") throw invalid;
  await requireValidRefName(git, directory, branchRef(name), invalid);
}

export function readBranchTarget(
  git: GitCommandRunner,
  directory: string,
  name: string,
) {
  return readRefTarget(git, directory, `${branchRef(name)}^{commit}`);
}

export function worktreeHolding(
  worktrees: readonly RepositoryWorktree[],
  name: string,
) {
  return worktrees.find((worktree) => worktree.head.branch === name);
}

export async function operationBranches(
  git: GitCommandRunner,
  directory: string,
  worktrees: readonly RepositoryWorktree[],
): Promise<ReadonlyMap<string, string>> {
  const common = await readGitCommonDirectory(git, directory);
  const read = (path: string) => readFile(path, "utf8").catch(() => "");
  const held = async (gitDirectory: string, worktreePath: string) =>
    (
      await Promise.all(
        operationBranchFiles.map((file) => read(join(gitDirectory, file))),
      )
    )
      .flatMap((content) => content.split("\n"))
      .filter((line) => line !== "" && !/^[0-9a-f]{40,64}$/.test(line))
      .map(
        (line) => [line.replace(/^refs\/heads\//, ""), worktreePath] as const,
      );
  const linked = await readdir(join(common, "worktrees")).catch(
    (): string[] => [],
  );
  const main = worktrees.find((worktree) => worktree.main);
  const entries = await Promise.all([
    held(common, main?.path ?? common),
    ...linked.map(async (id) => {
      const gitDirectory = join(common, "worktrees", id);
      const entry = (await read(join(gitDirectory, "gitdir"))).trim();
      return held(
        gitDirectory,
        await canonicalizePath(dirname(resolve(gitDirectory, entry))),
      );
    }),
  ]);
  return new Map(entries.flat());
}

export async function readLocalBranch(
  git: GitCommandRunner,
  directory: string,
  worktrees: readonly RepositoryWorktree[],
  name: string,
): Promise<LocalBranch> {
  const output = await runRepositoryGit(
    git,
    directory,
    ["for-each-ref", `--format=${localBranchFormat}`, branchRef(name)],
    refCommand,
  );
  const fields = parseForEachRef(output).find(
    ([refName]) => refName === branchRef(name),
  );
  const { worktreePath: _raw, ...branch } = (fields === undefined
    ? undefined
    : localBranchFromFields(fields)) ?? { name };
  const holder = worktreeHolding(worktrees, name);
  return holder === undefined
    ? branch
    : { ...branch, worktreePath: holder.path };
}

export function setUpstreamArguments(
  name: string,
  upstream: BranchUpstreamTarget,
) {
  return [
    "branch",
    `--set-upstream-to=refs/remotes/${upstream.remote}/${upstream.name}`,
    name,
  ];
}

export async function requireRemoteBranch(
  git: GitCommandRunner,
  directory: string,
  upstream: BranchUpstreamTarget,
) {
  const name = `${upstream.remote}/${upstream.name}`;
  try {
    await runRepositoryGit(
      git,
      directory,
      ["rev-parse", "--verify", "--quiet", `refs/remotes/${name}`],
      refCommand,
    );
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    throw isGitRejection(error)
      ? ({
          _tag: "RefMissing",
          name,
        } satisfies RepositoryBranchesOperationFailure)
      : branchWriteFailed(error, name);
  }
}

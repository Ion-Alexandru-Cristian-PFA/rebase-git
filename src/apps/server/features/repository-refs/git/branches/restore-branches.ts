import type {
  BranchSettings,
  RepositoryBranchesOperationFailure,
  RestoreRepositoryBranches,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import { uninterruptible } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  fullListing,
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { branchWriteFailed } from "#server/features/repository-refs/git/branches/branch-failures.ts";
import { branchRef } from "#server/features/repository-refs/git/branches/branch-git.ts";
import {
  readRefTargets,
  refCommand,
} from "#server/features/repository-refs/git/ref-git.ts";

export async function readBranchSettings(
  git: GitCommandRunner,
  directory: string,
  names: readonly string[],
): Promise<readonly BranchSettings[]> {
  const output = await runRepositoryGit(
    git,
    directory,
    ["config", "--local", "--null", "--get-regexp", "^branch\\."],
    { ...refCommand, ...fullListing, exitCodes: [0, 1] },
  );
  const entries = output.split("\0").flatMap((entry) => {
    const [, name = "", key = "", value = ""] =
      /^branch\.([^\n]+)\.([^.\n]+)(?:\n([\s\S]*))?$/.exec(entry) ?? [];
    return name === "" ? [] : [{ name, key, value }];
  });
  const byName = Map.groupBy(entries, ({ name }) => name);
  return names.flatMap((name) => {
    const settings = byName.get(name);
    return settings === undefined
      ? []
      : [{ name, entries: settings.map(({ key, value }) => ({ key, value })) }];
  });
}

export async function restoreBranches(
  git: GitCommandRunner,
  { branches, worktreePath }: RestoreRepositoryBranches,
) {
  const refs = await readRefTargets(git, worktreePath, ["refs/heads"]);
  const missing = branches.filter(({ name }) => !refs.has(branchRef(name)));
  const taken = branches
    .filter(({ name, target }) => {
      const existing = refs.get(branchRef(name));
      return existing !== undefined && existing !== target;
    })
    .map(({ name }) => name);
  await uninterruptible(async () => {
    try {
      await runRepositoryGit(git, worktreePath, ["update-ref", "--stdin"], {
        ...refCommand,
        input: missing
          .map(({ name, target }) => `create ${branchRef(name)} ${target}\n`)
          .join(""),
      });
    } catch (error) {
      if (!isGitFailed(error)) throw error;
      const lost = /nonexistent object ([0-9a-f]+)/.exec(error.detail)?.[1];
      const [first] = missing;
      throw lost !== undefined
        ? ({
            _tag: "RefMissing",
            name: lost,
          } satisfies RepositoryBranchesOperationFailure)
        : branchWriteFailed(error, first?.name ?? "");
    }
    try {
      for (const { name, entries } of missing) {
        await removeBranchSettings(git, worktreePath, name);
        for (const { key, value } of entries)
          await runRepositoryGit(
            git,
            worktreePath,
            ["config", "--local", "--add", `branch.${name}.${key}`, value],
            refCommand,
          );
      }
    } catch (error) {
      await runRepositoryGit(git, worktreePath, ["update-ref", "--stdin"], {
        ...refCommand,
        input: missing
          .map(({ name, target }) => `delete ${branchRef(name)} ${target}\n`)
          .join(""),
      });
      throw error;
    }
  });
  return { taken };
}

export function removeBranchSettings(
  git: GitCommandRunner,
  directory: string,
  name: string,
) {
  return runRepositoryGit(
    git,
    directory,
    ["config", "--local", "--remove-section", `branch.${name}`],
    { ...refCommand, exitCodes: [0, 1, 128] },
  );
}

import { SettledDay } from "#contracts/branch-settling/branch-settling.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  settledGroups,
  settlePolicy,
} from "#server/features/branch-settling/branch-settling.ts";
import {
  branchRef,
  operationBranches,
  worktreeHolding,
} from "#server/features/repository-refs/git/branches/branch-git.ts";
import {
  deleteLocals,
  unmergedBranches,
} from "#server/features/repository-refs/git/branches/delete-branches.ts";
import {
  readRefTarget,
  readRefTargets,
} from "#server/features/repository-refs/git/ref-git.ts";
import { removeWorktree } from "#server/features/repository-worktrees/repository-worktrees.ts";
import type { RepositoryAccess } from "#server/repository/repository-access.ts";
import {
  type RepositoryCoordination,
  withRemoteLock,
} from "#server/repository/repository-coordination.ts";

const dayMilliseconds = 86_400_000;
const isSettledDay = (value: unknown) => SettledDay.safeParse(value).success;

export interface SettledCandidate {
  readonly name: string;
  readonly mergedTip?: string;
}

export function settledLongEnough(
  settled: string,
  today: string,
  days: number,
) {
  return (
    days > 0 &&
    isSettledDay(settled) &&
    (Date.parse(today) - Date.parse(settled)) / dayMilliseconds >= days
  );
}

export async function deleteSettledBranches(
  git: GitCommandRunner,
  access: RepositoryAccess,
  coordination: RepositoryCoordination,
  directory: string,
  candidates: readonly SettledCandidate[],
) {
  let deleted = false;
  const skippedWorktrees: string[] = [];
  for (const group of settledGroups(candidates)) {
    const groupDeleted = await coordination
      .run(directory, withRemoteLock(settlePolicy, true), () =>
        deleteSettledGroup(
          git,
          access,
          coordination,
          directory,
          group,
          skippedWorktrees,
        ),
      )
      .catch(() => true);
    deleted ||= groupDeleted;
  }
  return { deleted, skippedWorktrees };
}

async function deleteSettledGroup(
  git: GitCommandRunner,
  access: RepositoryAccess,
  coordination: RepositoryCoordination,
  directory: string,
  candidates: readonly SettledCandidate[],
  skippedWorktrees: string[],
) {
  const refs = await readRefTargets(git, directory);
  const settled = candidates.flatMap(({ name, mergedTip }) => {
    const target = refs.get(branchRef(name));
    return target === undefined ||
      (mergedTip !== undefined && mergedTip !== target)
      ? []
      : [{ local: { name, target }, mergedAtTip: mergedTip !== undefined }];
  });
  if (settled.length === 0) return false;
  const unchecked = settled.flatMap(({ local, mergedAtTip }) =>
    mergedAtTip ? [] : [{ local }],
  );
  const unmerged = new Set(
    unchecked.length === 0
      ? []
      : (await unmergedBranches(git, directory, unchecked, refs)).map(
          ({ branch }) => branch.local?.name,
        ),
  );
  const worktrees = await access.worktrees(directory);
  const busy = await operationBranches(git, directory, worktrees);
  const deletable = [];
  for (const { local } of settled) {
    if (unmerged.has(local.name) || busy.has(local.name)) continue;
    const holder = worktreeHolding(worktrees, local.name);
    if (holder !== undefined) {
      if (
        (await readRefTarget(git, directory, branchRef(local.name))) !==
        local.target
      )
        continue;
      try {
        await removeWorktree(git, coordination, {
          worktreePath: directory,
          target: holder.path,
          confirmation: "automatic",
        });
      } catch {
        skippedWorktrees.push(holder.path);
        continue;
      }
    }
    deletable.push(local);
  }
  if (deletable.length === 0) return false;
  await deleteLocals(git, directory, deletable).catch(() => undefined);
  return true;
}

import type { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type {
  BranchCommitSummary,
  BranchDeletion,
  DeleteRepositoryBranches,
  ReadUnmergedBranches,
  RepositoryBranchesDeleted,
  RepositoryBranchesOperationFailure,
  UnmergedBranch,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import type { RepositoryWorktree } from "#contracts/repository-refs/repository-refs.contract.ts";
import { uninterruptible } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  branchRef,
  operationBranches,
  worktreeHolding,
} from "#server/features/repository-refs/git/branches/branch-git.ts";
import {
  isGitRejected,
  type RefTargets,
  readRefTargets,
  refCommand,
} from "#server/features/repository-refs/git/ref-git.ts";
import { deleteRemoteRefs } from "#server/features/repository-refs/git/remote-ref-deletes.ts";
import type { RepositoryAccess } from "#server/repository/repository-access.ts";

const listedCommits = 20;
const unmergedChecks = 8;

type LocalTarget = NonNullable<BranchDeletion["local"]>;
type RemoteTarget = NonNullable<BranchDeletion["remote"]>;

type DeletionFailure = RepositoryBranchesOperationFailure | RepositoryRejected;

interface PushedDeletes {
  readonly deleted: readonly RemoteTarget[];
  readonly failure?: DeletionFailure;
}

export async function deleteBranches(
  git: GitCommandRunner,
  access: RepositoryAccess,
  { branches, force, worktreePath }: DeleteRepositoryBranches,
): Promise<RepositoryBranchesDeleted> {
  const refs = await readRefTargets(git, worktreePath);
  const worktrees = await access.worktrees(worktreePath);
  const operations = await operationBranches(git, worktreePath, worktrees);
  const problem = branches
    .map((branch) => deletionProblem(branch, refs, worktrees, operations))
    .find(isDefined);
  if (problem !== undefined) throw problem;
  const unmerged = force
    ? []
    : await unmergedBranches(git, worktreePath, branches, refs);
  const deleting = branches.filter(
    (branch) => !unmerged.some((entry) => entry.branch === branch),
  );
  const remotes = await deleteRemotes(
    git,
    worktreePath,
    deleting.flatMap(({ remote }) => (remote === undefined ? [] : [remote])),
  );
  const deleted = deleting.filter(
    ({ remote }) => remote === undefined || remotes.deleted.includes(remote),
  );
  const held =
    remotes.deleted.length === 0
      ? undefined
      : await firstHeld(git, access, worktreePath, deleted);
  if (held !== undefined) throw held;
  await deleteLocals(
    git,
    worktreePath,
    deleted.flatMap(({ local }) => (local === undefined ? [] : [local])),
  );
  if (remotes.failure === undefined) return { deleted, unmerged };
  if (deleted.length === 0) throw remotes.failure;
  return { deleted, unmerged, failure: remotes.failure };
}

async function firstHeld(
  git: GitCommandRunner,
  access: RepositoryAccess,
  directory: string,
  branches: readonly BranchDeletion[],
) {
  const worktrees = await access.worktrees(directory);
  const operations = await operationBranches(git, directory, worktrees);
  return branches
    .map(({ local }) => heldBy(local, worktrees, operations))
    .find(isDefined);
}

function heldBy(
  local: BranchDeletion["local"],
  worktrees: readonly RepositoryWorktree[],
  operations: ReadonlyMap<string, string>,
): RepositoryBranchesOperationFailure | undefined {
  if (local === undefined) return undefined;
  const worktreePath =
    worktreeHolding(worktrees, local.name)?.path ?? operations.get(local.name);
  return worktreePath === undefined
    ? undefined
    : { _tag: "BranchCheckedOutElsewhere", name: local.name, worktreePath };
}

export async function readUnmergedBranches(
  git: GitCommandRunner,
  { branches, worktreePath }: ReadUnmergedBranches,
) {
  const refs = await readRefTargets(git, worktreePath);
  return unmergedBranches(git, worktreePath, branches, refs);
}

function deletionProblem(
  { local, remote }: BranchDeletion,
  refs: RefTargets,
  worktrees: readonly RepositoryWorktree[],
  operations: ReadonlyMap<string, string>,
): RepositoryBranchesOperationFailure | undefined {
  return (
    heldBy(local, worktrees, operations) ??
    (local === undefined
      ? undefined
      : targetProblem(refs, branchRef(local.name), local.name, local.target)) ??
    (remote === undefined
      ? undefined
      : targetProblem(
          refs,
          remoteRef(remote),
          remoteLabel(remote),
          remote.target,
        ))
  );
}

function targetProblem(
  refs: RefTargets,
  ref: string,
  name: string,
  expected: string,
): RepositoryBranchesOperationFailure | undefined {
  const target = refs.get(ref);
  if (target === undefined) return { _tag: "RefMissing", name };
  return target === expected ? undefined : { _tag: "BranchMoved", name };
}

export async function unmergedBranches(
  git: GitCommandRunner,
  directory: string,
  branches: readonly BranchDeletion[],
  refs: RefTargets,
) {
  const deleting = new Set(branches.flatMap(deletedRefs));
  const kept = [
    ...new Set(
      [...refs]
        .filter(([ref]) => !deleting.has(ref))
        .map(([, target]) => `^${target}`),
    ),
  ];
  const onlyOn = (targets: readonly string[]) =>
    [...new Set(targets), ...kept, ""].join("\n");
  const lost = await countCommits(
    git,
    directory,
    onlyOn(branches.flatMap(targets)),
  );
  if (lost === 0) return [];
  const entries: (UnmergedBranch | undefined)[] = [];
  for (let start = 0; start < branches.length; start += unmergedChecks)
    entries.push(
      ...(await Promise.all(
        branches
          .slice(start, start + unmergedChecks)
          .map((branch) =>
            unmergedBranch(git, directory, branch, onlyOn(targets(branch))),
          ),
      )),
    );
  return entries.filter(isDefined);
}

async function unmergedBranch(
  git: GitCommandRunner,
  directory: string,
  branch: BranchDeletion,
  revisions: string,
): Promise<UnmergedBranch | undefined> {
  const commits = parseCommits(
    await runRepositoryGit(
      git,
      directory,
      [
        "log",
        "--no-show-signature",
        "--format=%H%x00%s",
        `--max-count=${listedCommits}`,
        "--stdin",
      ],
      { ...refCommand, input: revisions },
    ),
  );
  if (commits.length === 0) return undefined;
  const count =
    commits.length < listedCommits
      ? commits.length
      : await countCommits(git, directory, revisions);
  return { branch, commits, count };
}

async function countCommits(
  git: GitCommandRunner,
  directory: string,
  revisions: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    ["rev-list", "--count", "--stdin"],
    { ...refCommand, input: revisions },
  );
  return Number.parseInt(output.trim(), 10);
}

async function deleteRemotes(
  git: GitCommandRunner,
  directory: string,
  remotes: readonly RemoteTarget[],
): Promise<PushedDeletes> {
  const deleted: RemoteTarget[] = [];
  for (const [remote, group] of Map.groupBy(remotes, ({ remote }) => remote)) {
    const pushed = await deleteRemoteRefs(
      git,
      directory,
      remote,
      group.map((branch) => ({
        ref: branchRef(branch.name),
        target: branch.target,
        source: branch,
      })),
    );
    deleted.push(...pushed.deleted);
    const { failure } = pushed;
    if (failure !== undefined)
      return {
        deleted,
        failure:
          failure._tag === "RemoteMoved"
            ? { _tag: "BranchMoved", name: remoteLabel(failure.source) }
            : failure,
      };
  }
  return { deleted };
}

export async function deleteLocals(
  git: GitCommandRunner,
  directory: string,
  locals: readonly LocalTarget[],
) {
  if (locals.length === 0) return;
  await uninterruptible(() => deleteRefsAndConfig(git, directory, locals));
}

async function deleteRefsAndConfig(
  git: GitCommandRunner,
  directory: string,
  locals: readonly LocalTarget[],
) {
  try {
    await runRepositoryGit(git, directory, ["update-ref", "--stdin"], {
      ...refCommand,
      input: locals
        .map(({ name, target }) => `delete ${branchRef(name)} ${target}\n`)
        .join(""),
    });
  } catch (error) {
    if (!isGitRejected(error)) throw error;
    throw {
      _tag: "BranchMoved",
      name:
        /'refs\/heads\/([^']+)'/.exec(error.detail)?.[1] ??
        locals[0]?.name ??
        "",
    } satisfies RepositoryBranchesOperationFailure;
  }
  for (const { name } of locals)
    await runRepositoryGit(
      git,
      directory,
      ["config", "--remove-section", `branch.${name}`],
      { ...refCommand, exitCodes: [0, 1, 128] },
    );
}

function deletedRefs({ local, remote }: BranchDeletion) {
  return [
    ...(local === undefined ? [] : [branchRef(local.name)]),
    ...(remote === undefined ? [] : [remoteRef(remote)]),
  ];
}

function targets({ local, remote }: BranchDeletion) {
  return [local?.target, remote?.target].filter(isDefined);
}

function remoteRef(remote: RemoteTarget) {
  return `refs/remotes/${remoteLabel(remote)}`;
}

function remoteLabel(remote: Pick<RemoteTarget, "name" | "remote">) {
  return `${remote.remote}/${remote.name}`;
}

function parseCommits(log: string): readonly BranchCommitSummary[] {
  return log
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => {
      const [oid = "", subject = ""] = line.split("\0");
      return { oid, subject: subject.slice(0, 512) };
    });
}

function isDefined<Value>(value: Value | undefined): value is Value {
  return value !== undefined;
}

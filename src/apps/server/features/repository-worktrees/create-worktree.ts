import { lstat, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { RepositoryWorktree } from "#contracts/repository-refs/repository-refs.contract.ts";
import type {
  CreateWorktree,
  WorktreeCreated,
  WorktreeRejected,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { uninterruptible } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  type GitFailed,
  isGitFailed,
  runRepositoryGit,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { branchWriteFailed } from "#server/features/repository-refs/git/branches/branch-failures.ts";
import {
  readBranchTarget,
  requireRemoteBranch,
  requireValidBranchName,
  setUpstreamArguments,
  worktreeHolding,
} from "#server/features/repository-refs/git/branches/branch-git.ts";
import { readDefaultBranch } from "#server/features/repository-refs/git/branches/default-branch.ts";
import {
  carryingChanges,
  switchTo,
} from "#server/features/repository-refs/git/checkout-repository-ref.ts";
import { refCommand } from "#server/features/repository-refs/git/ref-git.ts";
import {
  copyIgnoredFiles,
  withoutLinks,
} from "#server/features/repository-worktrees/ignored-files.ts";
import { countChanges } from "#server/features/repository-worktrees/worktree-changes.ts";
import {
  readWorktreeFolder,
  type WorktreePaths,
} from "#server/features/repository-worktrees/worktree-location.ts";
import { readWorktrees } from "#server/repository/repository-access.ts";
import {
  type RepositoryCoordination,
  type RepositoryWritePolicy,
  withRemoteLock,
} from "#server/repository/repository-coordination.ts";

const worktreeCommand = {
  ...refCommand,
  timeoutMilliseconds: worktreeTimeoutMilliseconds,
};

export const worktreePolicy: RepositoryWritePolicy = {
  name: "change worktrees",
  locks: ["refs"],
  duringOperation: "proceed",
};

const movePolicy: RepositoryWritePolicy = {
  name: "move the branch to a worktree",
  locks: ["refs", "worktree"],
  duringOperation: "block",
};

interface WorktreeDependencies {
  readonly coordination: Pick<RepositoryCoordination, "run">;
  readonly paths: WorktreePaths;
}

export async function openWorktree(
  git: GitCommandRunner,
  dependencies: WorktreeDependencies,
  command: CreateWorktree,
): Promise<WorktreeCreated> {
  const { start, worktreePath: directory } = command;
  const main = (await readWorktrees(git, directory)).find(
    (worktree) => worktree.main && worktree.missing !== true,
  );
  if (start._tag === "Branch" && main?.head.branch === start.name)
    return moveBranch(git, dependencies, main, command);
  const created = await dependencies.coordination.run(
    directory,
    withRemoteLock(
      worktreePolicy,
      start._tag === "NewBranch" && start.track !== undefined,
    ),
    () => createWorktree(git, dependencies.paths, command),
  );
  return {
    ...created,
    ...(main && (await copyIgnored(git, main.path, created.worktreePath))),
  };
}

async function moveBranch(
  git: GitCommandRunner,
  { coordination, paths }: WorktreeDependencies,
  { path: main }: RepositoryWorktree,
  command: CreateWorktree,
): Promise<WorktreeCreated> {
  const { name } = command.start;
  const inMain = <Value>(run: () => Promise<Value>) =>
    coordination.run(main, movePolicy, run);
  const { mainBranch, worktreePath } = await inMain(async () => {
    const mainBranch = await freeDefaultBranch(git, main, name);
    const path = await folderFor(git, paths, command);
    await uninterruptible(() =>
      addWorktree(git, main, name, path, ["--detach"]),
    );
    return { mainBranch, worktreePath: await realpath(path) };
  });
  try {
    const copied = await copyIgnored(git, main, worktreePath);
    const stash = await inMain(() =>
      uninterruptible(() =>
        handOver(git, { main, mainBranch, name, worktreePath }),
      ),
    );
    return { worktreePath, mainBranch, ...stash, ...copied };
  } catch (error) {
    await deleteWorktree(git, main, { path: worktreePath }).catch(
      () => undefined,
    );
    throw error;
  }
}

export function deleteWorktree(
  git: GitCommandRunner,
  directory: string,
  { path, missing }: Pick<RepositoryWorktree, "path" | "missing">,
  force = false,
) {
  return uninterruptible(async () => {
    const remove = async () => {
      await runRepositoryGit(
        git,
        directory,
        [
          "-c",
          "status.showUntrackedFiles=all",
          "worktree",
          "remove",
          ...(force ? ["--force"] : []),
          path,
        ],
        worktreeCommand,
      );
    };
    if (process.platform === "win32" && missing !== true)
      await withoutLinks(git, path, { untracked: force }, remove);
    else await remove();
  });
}

async function handOver(
  git: GitCommandRunner,
  {
    main,
    mainBranch,
    name,
    worktreePath,
  }: {
    readonly main: string;
    readonly mainBranch: string;
    readonly name: string;
    readonly worktreePath: string;
  },
): Promise<Pick<WorktreeCreated, "stash">> {
  const holder = worktreeHolding(await readWorktrees(git, main), name);
  if (holder?.path !== main) throw { _tag: "BranchMoved" as const, name };
  const swap = async () => {
    await switchTo(git, main, mainBranch);
    try {
      await switchTo(git, worktreePath, name);
    } catch (error) {
      await switchTo(git, main, name);
      throw error;
    }
  };
  const { staged, unstaged } = await countChanges(git, main);
  if (staged + unstaged === 0) {
    await swap();
    return {};
  }
  const stash = await carryingChanges(
    git,
    { from: main, to: worktreePath, target: mainBranch },
    swap,
  );
  return stash === "restored" || stash.outcome === "Backup"
    ? {}
    : { stash: stash.oid };
}

async function freeDefaultBranch(
  git: GitCommandRunner,
  main: string,
  leaving: string,
) {
  const name = await readDefaultBranch(git, main);
  if (name === undefined || name === leaving) throw rejected("NoDefaultBranch");
  const holder = worktreeHolding(await readWorktrees(git, main), name);
  if (holder !== undefined)
    throw {
      _tag: "BranchCheckedOutElsewhere" as const,
      name,
      worktreePath: holder.path,
    };
  return name;
}

async function copyIgnored(git: GitCommandRunner, from: string, to: string) {
  const skippedFiles = await copyIgnoredFiles(git, from, to);
  return skippedFiles === 0 ? {} : { skippedFiles };
}

async function createWorktree(
  git: GitCommandRunner,
  paths: WorktreePaths,
  command: CreateWorktree,
) {
  const { start, worktreePath: directory } = command;
  const path = await folderFor(git, paths, command);
  if (start._tag === "Branch") {
    if ((await readBranchTarget(git, directory, start.name)) === undefined)
      throw { _tag: "RefMissing" as const, name: start.name };
    await addWorktree(git, directory, start.name, path);
  } else {
    const { name, startPoint, track } = start;
    await requireValidBranchName(git, directory, name);
    if (track !== undefined) await requireRemoteBranch(git, directory, track);
    try {
      await runRepositoryGit(
        git,
        directory,
        ["branch", "--no-track", name, startPoint],
        refCommand,
      );
    } catch (error) {
      if (!isGitFailed(error)) throw error;
      throw /not a valid object name/i.test(error.detail)
        ? { _tag: "RefMissing" as const, name: startPoint }
        : branchWriteFailed(error, name);
    }
    try {
      if (track !== undefined)
        await runRepositoryGit(
          git,
          directory,
          setUpstreamArguments(name, track),
          refCommand,
        ).catch((error: unknown) => {
          throw isGitFailed(error) ? branchWriteFailed(error, name) : error;
        });
      await addWorktree(git, directory, name, path);
    } catch (error) {
      await runRepositoryGit(git, directory, ["branch", "-D", name], {
        ...refCommand,
        signal: new AbortController().signal,
      }).catch(() => undefined);
      throw error;
    }
  }
  return { worktreePath: await realpath(path).catch(() => path) };
}

async function addWorktree(
  git: GitCommandRunner,
  directory: string,
  branch: string,
  path: string,
  options: readonly string[] = [],
) {
  try {
    await runRepositoryGit(
      git,
      directory,
      ["worktree", "add", ...options, path, branch],
      worktreeCommand,
    );
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    if (!(await isReady(git, directory, path))) throw addFailed(error, branch);
  }
}

async function isReady(git: GitCommandRunner, directory: string, path: string) {
  const added = await realpath(path).catch(() => path);
  return (await readWorktrees(git, directory)).some(
    (worktree) =>
      worktree.path === added &&
      worktree.missing !== true &&
      worktree.locked === undefined,
  );
}

function addFailed(error: GitFailed, branch: string) {
  if (/^fatal: '.*' already exists$/m.test(error.detail))
    return rejected("FolderExists");
  const holder = /already (?:checked out|used by worktree) at '([^']+)'/.exec(
    error.detail,
  )?.[1];
  if (holder !== undefined)
    return {
      _tag: "BranchCheckedOutElsewhere" as const,
      name: branch,
      worktreePath: holder,
    };
  return branchWriteFailed(error, branch);
}

async function folderFor(
  git: GitCommandRunner,
  paths: WorktreePaths,
  command: CreateWorktree,
) {
  const { start, worktreePath: directory } = command;
  const path =
    command.path ?? (await freeFolder(git, paths, directory, start.name));
  if (!isAbsolute(path)) throw rejected("NotAbsolute");
  if (!(await folderIsFree(path))) throw rejected("FolderExists");
  return path;
}

async function freeFolder(
  git: GitCommandRunner,
  paths: WorktreePaths,
  directory: string,
  branch: string,
) {
  const [folder, worktrees] = await Promise.all([
    readWorktreeFolder(git, paths, directory),
    readWorktrees(git, directory),
  ]);
  const taken = new Set(worktrees.map(({ path }) => path));
  const wanted = join(folder, branch.replace(/[\\/:*?"<>|]/g, "-"));
  let path = wanted;
  for (let next = 2; taken.has(path) || !(await folderIsFree(path)); next++)
    path = `${wanted}-${next}`;
  return path;
}

async function folderIsFree(path: string) {
  try {
    return (await readdir(path)).length === 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    await changeIo(() => lstat(path));
    return false;
  }
}

function rejected(reason: WorktreeRejected["reason"]): WorktreeRejected {
  return { _tag: "WorktreeRejected", reason };
}

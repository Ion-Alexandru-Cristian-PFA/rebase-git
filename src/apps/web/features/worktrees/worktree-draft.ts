import type {
  RemoteBranch,
  RepositoryRefs,
  RepositoryWorktree,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type {
  WorktreeFolder,
  WorktreeStart,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  branchNameProblem,
  type StartPoint,
  unbornProblem,
} from "#web/features/refs/ref-kinds.ts";
import { listenerBus } from "#web/lib/listener-bus.ts";

export interface WorktreeDraft {
  readonly name: string;
  readonly start: StartPoint | undefined;
}

export type WorktreePlan =
  | { readonly _tag: "Invalid"; readonly message: string | undefined }
  | { readonly _tag: "Switch"; readonly path: string; readonly name: string }
  | { readonly _tag: "Create"; readonly start: WorktreeStart };

export const worktreeDrafts = listenerBus<WorktreeDraft>();

export function worktreeName(path: string) {
  return folderNames(path).at(-1) ?? path;
}

export function worktreeNames(
  worktrees: readonly Pick<RepositoryWorktree, "path">[],
): ReadonlyMap<string, string> {
  const folders = worktrees.map(({ path }) => folderNames(path));
  const ending = (of: readonly string[], length: number) =>
    of.slice(-length).join("/");
  const unique = (names: readonly string[], index: number) => {
    let length = 1;
    while (
      length < names.length &&
      folders.some(
        (other, at) =>
          at !== index && ending(other, length) === ending(names, length),
      )
    )
      length++;
    return ending(names, length);
  };
  return new Map(
    worktrees.map(({ path }, index) => [
      path,
      unique(folders[index] ?? [], index),
    ]),
  );
}

function folderNames(path: string) {
  return path.split(/[\\/]/).filter((part) => part.length > 0);
}

export function worktreeFolderPath(
  { folder, separator }: WorktreeFolder,
  branch: string,
) {
  const parent = folder.replace(/[\\/]+$/, "");
  return `${parent}${separator}${worktreeFolderName(branch)}`;
}

export function worktreeFolderName(branch: string) {
  return branch.replace(/[\\/:*?"<>|]/g, "-");
}

function startPointAt({
  name,
  remote,
  target,
}: RemoteBranch): StartPoint | undefined {
  return target === undefined
    ? undefined
    : {
        label: `${remote}/${name}`,
        name,
        oid: target,
        track: { name, remote },
      };
}

function remoteStartPoint(
  refs: RepositoryRefs,
  name: string,
): StartPoint | undefined {
  const matches = refs.remoteBranches.filter((branch) => branch.name === name);
  const match = matches.find(({ remote }) => remote === "origin") ?? matches[0];
  return match === undefined ? undefined : startPointAt(match);
}

export function resolveWorktree(
  refs: RepositoryRefs,
  text: string,
  chosen: StartPoint | undefined,
  fallback: StartPoint | undefined,
): {
  readonly name: string;
  readonly start: StartPoint | undefined;
  readonly plan: WorktreePlan;
} {
  const remote =
    chosen !== undefined || refs.branches.some(({ name }) => name === text)
      ? undefined
      : refs.remoteBranches.find(
          (branch) => `${branch.remote}/${branch.name}` === text,
        );
  if (remote === undefined) {
    const start = chosen ?? remoteStartPoint(refs, text) ?? fallback;
    return { name: text, start, plan: planWorktree(refs, text, start) };
  }
  const { name } = remote;
  const start = startPointAt(remote);
  const follows = refs.branches.find((branch) => branch.name === name)?.upstream
    ?.name;
  return {
    name,
    start,
    plan:
      follows === undefined || follows === text
        ? planWorktree(refs, name, start)
        : {
            _tag: "Invalid",
            message: `${name} already exists and follows ${follows}.`,
          },
  };
}

function planWorktree(
  refs: RepositoryRefs,
  name: string,
  start: StartPoint | undefined,
): WorktreePlan {
  const branch = refs.branches.find((candidate) => candidate.name === name);
  const holder =
    branch?.worktreePath === undefined
      ? undefined
      : refs.worktrees.find(({ path }) => path === branch.worktreePath);
  if (holder?.missing === true)
    return {
      _tag: "Invalid",
      message: `Prune ${worktreeName(holder.path)} first.`,
    };
  if (branch?.worktreePath !== undefined)
    return {
      _tag: "Switch",
      path: branch.worktreePath,
      name: worktreeName(branch.worktreePath),
    };
  if (branch !== undefined)
    return { _tag: "Create", start: { _tag: "Branch", name } };
  const message = branchNameProblem(refs, name);
  if (message !== undefined || start === undefined)
    return { _tag: "Invalid", message: message ?? unbornProblem };
  return {
    _tag: "Create",
    start: {
      _tag: "NewBranch",
      name,
      startPoint: start.oid,
      ...(start.track === undefined ? {} : { track: start.track }),
    },
  };
}

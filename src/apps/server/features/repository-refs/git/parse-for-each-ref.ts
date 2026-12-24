import type {
  BranchUpstream,
  LocalBranch,
  RemoteBranch,
  RemoteDefaultBranch,
  RepositoryTag,
} from "#contracts/repository-refs/repository-refs.contract.ts";

export const localBranchFormat = branchFormat("%(upstream:track,nobracket)");
export const listedBranchFormat = branchFormat("%(upstream)");

function branchFormat(tracking: string) {
  return [
    "%(refname)",
    "%(objectname)",
    "%(upstream)",
    tracking,
    "%(worktreepath)",
    "%(symref)",
  ].join("%00");
}

export const remoteRefFormat = [
  "%(refname)",
  "%(objectname)",
  "%(symref)",
].join("%00");

export const tagFormat = [
  "%(refname)",
  "%(objectname)",
  "%(objecttype)",
  "%(*objectname)",
  "%(*objecttype)",
].join("%00");

export type RefFields = readonly string[];

const localBranchPrefix = "refs/heads/";
const remoteBranchPrefix = "refs/remotes/";
const tagPrefix = "refs/tags/";
const aheadPattern = /ahead (\d+)/;
const behindPattern = /behind (\d+)/;

export function parseForEachRef(stdout: string): readonly RefFields[] {
  return stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split("\0"));
}

export type BranchTracking = Omit<BranchUpstream, "name">;

export function localBranchFromFields(fields: RefFields) {
  return trackedBranchFromFields(fields, parseTracking(fields[3] ?? ""));
}

export function trackedBranchFromFields(
  [
    name = "",
    target = "",
    upstream = "",
    ,
    worktreePath = "",
    symref = "",
  ]: RefFields,
  tracking: BranchTracking,
): LocalBranch | undefined {
  if (!name.startsWith(localBranchPrefix) || symref.length > 0) {
    return undefined;
  }
  return {
    name: name.slice(localBranchPrefix.length),
    target,
    ...(upstream.length === 0
      ? {}
      : { upstream: { ...tracking, name: upstreamName(upstream) } }),
    ...(worktreePath.length === 0 ? {} : { worktreePath }),
  };
}

function upstreamName(ref: string) {
  return ref.startsWith(remoteBranchPrefix)
    ? ref.slice(remoteBranchPrefix.length)
    : ref;
}

export function remoteBranchFromFields(
  [name = "", target = "", symref = ""]: RefFields,
  remotes: readonly string[],
): RemoteBranch | undefined {
  if (!name.startsWith(remoteBranchPrefix) || symref.length > 0) {
    return undefined;
  }
  const qualified = name.slice(remoteBranchPrefix.length);
  const remote = remotes
    .filter((name) => qualified.startsWith(`${name}/`))
    .sort((a, b) => b.length - a.length)[0];
  const separator = remote?.length ?? qualified.indexOf("/");
  if (separator <= 0 || separator === qualified.length - 1) {
    return undefined;
  }
  return {
    name: qualified.slice(separator + 1),
    remote: qualified.slice(0, separator),
    target,
  };
}

export function remoteDefaultBranchFromFields([
  name = "",
  ,
  symref = "",
]: RefFields): RemoteDefaultBranch | undefined {
  if (
    !name.startsWith(remoteBranchPrefix) ||
    !name.endsWith("/HEAD") ||
    !symref.startsWith(remoteBranchPrefix)
  ) {
    return undefined;
  }
  const remote = name.slice(remoteBranchPrefix.length, -"/HEAD".length);
  const target = symref.slice(remoteBranchPrefix.length);
  if (!target.startsWith(`${remote}/`)) {
    return undefined;
  }
  const branch = target.slice(remote.length + 1);
  return branch.length === 0 ? undefined : { name: branch, remote };
}

export function tagFromFields([
  name = "",
  object = "",
  objectType = "",
  peeledObject = "",
  peeledObjectType = "",
]: RefFields): RepositoryTag | undefined {
  if (!name.startsWith(tagPrefix)) {
    return undefined;
  }
  const target =
    objectType === "commit"
      ? object
      : peeledObjectType === "commit"
        ? peeledObject
        : undefined;
  if (target === undefined) return undefined;
  return {
    name: name.slice(tagPrefix.length),
    target,
    ...(objectType === "tag" ? { object } : {}),
  };
}

export function parseTracking(track: string) {
  return {
    ahead: trackingCount(track, aheadPattern),
    behind: trackingCount(track, behindPattern),
    gone: track === "gone",
  };
}

function trackingCount(track: string, pattern: RegExp) {
  const match = pattern.exec(track);
  return match?.[1] === undefined ? 0 : Number(match[1]);
}

import { type Query, type QueryClient, skipToken } from "@tanstack/react-query";
import {
  type BranchUpstream,
  type RepositoryRefs,
  RepositoryRefsApi,
  type RepositoryRefTarget,
  type RevisionTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { StartPoint } from "#web/features/refs/ref-kinds.ts";
import {
  isRouteQuery,
  type QueryFailure,
  useEnvironmentQuery,
} from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  rejection,
} from "#web/platform/query/request-failure.ts";

export interface RepositoryRefsRead {
  readonly refs: RepositoryRefs | undefined;
  readonly restored: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly folderMissing: boolean | undefined;
  readonly retry: () => void;
  readonly read: () => Promise<RepositoryRefs | undefined>;
}

export type RepositoryRefActivation =
  | { readonly _tag: "AlreadyCurrent" }
  | {
      readonly _tag: "Checkout";
      readonly target: RevisionTarget;
      readonly worktreePath: string;
    }
  | { readonly _tag: "SwitchWorktree"; readonly worktreePath: string };

export function useRepositoryRefs(
  repositoryId: string | undefined,
  {
    refetchOnWindowFocus = false,
  }: { readonly refetchOnWindowFocus?: false | "always" } = {},
): RepositoryRefsRead {
  const query = useEnvironmentQuery(
    RepositoryRefsApi.read,
    repositoryId === undefined ? skipToken : { repositoryId },
    {
      changes: "refs",
      persist: "snapshot",
      gcTime: Number.POSITIVE_INFINITY,
      ...(refetchOnWindowFocus && { refetchOnWindowFocus }),
    },
  );
  const { refetch } = query;
  const retry = () => void refetch();
  return {
    refs: query.data,
    restored: query.data !== undefined && query.dataUpdatedAt === 0,
    loading:
      query.data === undefined && !query.isError && repositoryId !== undefined,
    error: query.isError ? describeFailure(query.error) : null,
    folderMissing: query.isError
      ? isFolderMissing(query.error)
      : query.isSuccess
        ? false
        : undefined,
    retry,
    read: async () => {
      const { data, isSuccess } = await refetch();
      return isSuccess ? data : undefined;
    },
  };
}

function isFolderMissing(failure: QueryFailure<typeof RepositoryRefsApi.read>) {
  const rejected = rejection(failure);
  return (
    rejected?._tag === "RepositoryRejected" &&
    rejected.reason === "FolderMissing"
  );
}

export function useScopedRepositoryRefs() {
  const scope = useRepositoryScope();
  return useRepositoryRefs(scope?.repositoryId);
}

export function useActiveHead() {
  const scope = useRepositoryScope();
  const { refs } = useRepositoryRefs(scope?.repositoryId);
  return refs === undefined || scope === undefined
    ? undefined
    : activeHead(refs, scope.worktreePath);
}

export function forgetRepositoryRefs(
  queryClient: QueryClient,
  environmentId: string,
  logicalRepositoryId: string,
) {
  forget(
    queryClient,
    (query) =>
      isRouteQuery(query, RepositoryRefsApi.read, environmentId) &&
      (query.meta?.repositoryId === logicalRepositoryId ||
        (query.state.data as RepositoryRefs | undefined)
          ?.logicalRepositoryId === logicalRepositoryId),
  );
}

export function forgetAllRepositoryRefs(queryClient: QueryClient) {
  forget(queryClient, (query) => isRouteQuery(query, RepositoryRefsApi.read));
}

function forget(
  queryClient: QueryClient,
  predicate: (query: Query) => boolean,
) {
  queryClient.removeQueries({ predicate, type: "inactive" });
  void queryClient.resetQueries({ predicate });
}

export function revisionName(target: RevisionTarget) {
  return target._tag === "Commit" ? target.oid.slice(0, 8) : target.name;
}

export function refTargetName(target: RepositoryRefTarget) {
  return target._tag === "RemoteBranch"
    ? `${target.remote}/${target.name}`
    : target.name;
}

export function resolveRefActivation(
  refs: RepositoryRefs,
  activeWorktreePath: string,
  target: RevisionTarget,
): RepositoryRefActivation {
  const checkout: RepositoryRefActivation = {
    _tag: "Checkout",
    target,
    worktreePath: mainWorktreePath(refs) ?? activeWorktreePath,
  };
  if (target._tag === "Commit")
    return activeHead(refs, activeWorktreePath)?.commit === target.oid
      ? { _tag: "AlreadyCurrent" }
      : checkout;
  if (target._tag === "RemoteBranch") {
    return refs.branches.some(
      (branch) =>
        branch.name === target.name &&
        (branch.upstream === undefined ||
          branch.upstream.name === `${target.remote}/${target.name}`),
    )
      ? resolveRefActivation(refs, activeWorktreePath, {
          _tag: "LocalBranch",
          name: target.name,
        })
      : checkout;
  }
  if (target._tag === "Tag") return checkout;

  const branch = refs.branches.find(
    (candidate) => candidate.name === target.name,
  );
  if (
    branch?.worktreePath !== undefined &&
    branch.worktreePath !== activeWorktreePath
  ) {
    return { _tag: "SwitchWorktree", worktreePath: branch.worktreePath };
  }
  return activeHead(refs, activeWorktreePath)?.branch === target.name
    ? { _tag: "AlreadyCurrent" }
    : checkout;
}

export function defaultBranchName({
  branches,
  remoteDefaultBranches: remotes = [],
}: RepositoryRefs) {
  const local = (name: string) =>
    branches.some((branch) => branch.name === name) ? name : undefined;
  return (
    remotes.find(({ remote }) => remote === "origin")?.name ??
    remotes[0]?.name ??
    local("main") ??
    local("master")
  );
}

export function mainWorktreePath({ worktrees }: RepositoryRefs) {
  return worktrees.find(({ main, missing }) => main && missing !== true)?.path;
}

export function activeHead(refs: RepositoryRefs, activeWorktreePath: string) {
  return refs.worktrees.find((worktree) => worktree.path === activeWorktreePath)
    ?.head;
}

export function headLabel({
  branch,
  commit,
}: RepositoryRefs["worktrees"][number]["head"]) {
  return branch ?? `Detached at ${commit.slice(0, 8)}`;
}

export function upstreamLabel(upstream: BranchUpstream | undefined) {
  return upstream?.name.replace(/^refs\/heads\//, "") ?? "";
}

export function headStartPoint(
  head: RepositoryRefs["worktrees"][number]["head"] | undefined,
): StartPoint | undefined {
  return head === undefined || isUnborn(head.commit)
    ? undefined
    : {
        label: head.branch ?? head.commit.slice(0, 8),
        name: "",
        oid: head.commit,
      };
}

export function isUnborn(commit: string | undefined) {
  return commit !== undefined && /^0+$/.test(commit);
}

export function resolveActiveWorktreePath(
  refs: RepositoryRefs,
  preferredPath: string,
): string {
  const present = refs.worktrees.filter((worktree) => !worktree.missing);
  if (present.some((worktree) => worktree.path === preferredPath)) {
    return preferredPath;
  }
  return (
    present.find((worktree) => worktree.main)?.path ??
    present[0]?.path ??
    preferredPath
  );
}

export type RefSourceTarget = RepositoryRefTarget | string;

export interface RefSource {
  readonly label: string;
  readonly ref: string | null;
  readonly commit: string;
}

export function refSource(
  refs: RepositoryRefs,
  target: RefSourceTarget,
): RefSource | undefined {
  if (typeof target === "string") {
    const branch = refs.branches.find((local) => local.target === target);
    if (branch !== undefined)
      return { label: branch.name, ref: branch.name, commit: target };
    const remote = refs.remoteBranches.find((ref) => ref.target === target);
    if (remote !== undefined)
      return remoteSource(remote.remote, remote.name, target);
    return { label: target.slice(0, 8), ref: null, commit: target };
  }
  switch (target._tag) {
    case "LocalBranch": {
      const commit = refs.branches.find(
        ({ name }) => name === target.name,
      )?.target;
      return commit === undefined
        ? undefined
        : { label: target.name, ref: target.name, commit };
    }
    case "RemoteBranch": {
      const commit = refs.remoteBranches.find(
        ({ name, remote }) => name === target.name && remote === target.remote,
      )?.target;
      return commit === undefined
        ? undefined
        : remoteSource(target.remote, target.name, commit);
    }
    case "Tag": {
      const commit = refs.tags.find(({ name }) => name === target.name)?.target;
      return commit === undefined
        ? undefined
        : { label: target.name, ref: target.name, commit };
    }
  }
}

export function refStartPoint(
  target: RepositoryRefTarget,
  refs: RepositoryRefs,
): StartPoint | undefined {
  const source = refSource(refs, target);
  if (source === undefined) return undefined;
  if (target._tag !== "RemoteBranch")
    return { label: source.label, name: "", oid: source.commit };
  return {
    label: source.label,
    name: target.name,
    oid: source.commit,
    track: { name: target.name, remote: target.remote },
  };
}

function remoteSource(remote: string, name: string, commit: string) {
  const ref = `${remote}/${name}`;
  return { label: ref, ref, commit };
}

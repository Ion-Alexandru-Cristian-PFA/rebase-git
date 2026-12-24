import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type {
  LocalBranch,
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { resolveAutomaticHistoryRoots } from "#web/features/commit-graph/scope/automatic-history-scope.ts";
import type { HistorySelection } from "#web/features/commit-graph/scope/history-scope.ts";

export function selectionExists(
  selection: HistorySelection,
  refs: RepositoryRefs,
) {
  switch (selection._tag) {
    case "AllBranches":
    case "Commit":
      return true;
    case "LocalBranch":
      return refs.branches.some((branch) => branch.name === selection.name);
    case "RemoteBranch":
      return refs.remoteBranches.some(
        (branch) =>
          branch.remote === selection.remote && branch.name === selection.name,
      );
    case "Tag":
      return refs.tags.some((tag) => tag.name === selection.name);
  }
}

export function selectionTargets(
  selection: HistorySelection,
  refs: RepositoryRefs,
): readonly HistorySelection[] {
  switch (selection._tag) {
    case "AllBranches":
      return [
        selection,
        ...refs.branches.map(
          ({ name }) => ({ _tag: "LocalBranch", name }) as const,
        ),
        ...refs.remoteBranches.map(
          ({ name, remote }) =>
            ({ _tag: "RemoteBranch", name, remote }) as const,
        ),
      ];
    case "Commit":
      return [selection];
    case "LocalBranch": {
      const branch = refs.branches.find(
        (candidate) => candidate.name === selection.name,
      );
      const upstream = findUpstream(branch, refs);
      return upstream === undefined
        ? [selection]
        : [selection, upstream.target];
    }
    case "RemoteBranch":
      return [
        selection,
        ...trackingBranches(selection, refs).map(
          (branch): RepositoryRefTarget => ({
            _tag: "LocalBranch",
            name: branch.name,
          }),
        ),
      ];
    case "Tag":
      return [selection];
  }
}

export function selectionRoots(
  selection: HistorySelection,
  refs: RepositoryRefs,
  activeWorktreePath: string,
): readonly RepositoryHistoryRefTarget[] {
  switch (selection._tag) {
    case "AllBranches":
      return [
        ...resolveAutomaticHistoryRoots(refs, activeWorktreePath),
        ...refs.branches.map(branchRoot),
        ...refs.remoteBranches.map(remoteBranchRoot),
      ].filter(isDefined);
    case "Commit":
      return [
        { name: selection.oid.slice(0, 7), oid: selection.oid, type: "commit" },
      ];
    case "LocalBranch": {
      const branch = refs.branches.find(
        (candidate) => candidate.name === selection.name,
      );
      if (branch === undefined) return [];
      return [branchRoot(branch), findUpstream(branch, refs)?.root].filter(
        isDefined,
      );
    }
    case "RemoteBranch": {
      const remoteBranch = refs.remoteBranches.find(
        (branch) =>
          branch.remote === selection.remote && branch.name === selection.name,
      );
      return [
        remoteBranch === undefined ? undefined : remoteBranchRoot(remoteBranch),
        ...trackingBranches(selection, refs).map(branchRoot),
      ].filter(isDefined);
    }
    case "Tag": {
      const tag = refs.tags.find(
        (candidate) => candidate.name === selection.name,
      );
      return tag?.target === undefined
        ? []
        : [{ name: tag.name, oid: tag.target, type: "tag" }];
    }
  }
}

function trackingBranches(
  selection: Extract<RepositoryRefTarget, { readonly _tag: "RemoteBranch" }>,
  refs: RepositoryRefs,
) {
  const upstreamName = `${selection.remote}/${selection.name}`;
  return refs.branches.filter(
    (branch) => branch.upstream?.name === upstreamName,
  );
}

function findUpstream(branch: LocalBranch | undefined, refs: RepositoryRefs) {
  if (branch?.upstream === undefined) return undefined;
  const separator = branch.upstream.name.indexOf("/");
  if (separator <= 0 || separator === branch.upstream.name.length - 1) {
    return undefined;
  }
  const remote = branch.upstream.name.slice(0, separator);
  const name = branch.upstream.name.slice(separator + 1);
  const upstream = refs.remoteBranches.find(
    (candidate) => candidate.remote === remote && candidate.name === name,
  );
  if (upstream?.target === undefined) return undefined;
  return {
    root: {
      name: `${remote}/${name}`,
      oid: upstream.target,
      type: "remote-branch" as const,
    },
    target: {
      _tag: "RemoteBranch" as const,
      name,
      remote,
    },
  };
}

function branchRoot(branch: LocalBranch) {
  return branch.target === undefined
    ? undefined
    : { name: branch.name, oid: branch.target, type: "branch" as const };
}

function remoteBranchRoot({
  name,
  remote,
  target,
}: RepositoryRefs["remoteBranches"][number]) {
  return target === undefined
    ? undefined
    : {
        name: `${remote}/${name}`,
        oid: target,
        type: "remote-branch" as const,
      };
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

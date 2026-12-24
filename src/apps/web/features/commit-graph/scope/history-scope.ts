import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type {
  LocalBranch,
  RepositoryRefs,
  RepositoryRefTarget,
  RevisionTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  resolveAutomaticHistoryRoots,
  resolveAutomaticHistorySelections,
} from "#web/features/commit-graph/scope/automatic-history-scope.ts";

export const automaticHistoryScope = { _tag: "Automatic" } as const;

export const allBranches = { _tag: "AllBranches" } as const;

export type HistorySelection = RevisionTarget | typeof allBranches;

export type HistoryScope =
  | typeof automaticHistoryScope
  | {
      readonly _tag: "Custom";
      readonly selections: readonly HistorySelection[];
    };

export interface ResolvedHistoryScope {
  readonly roots: readonly RepositoryHistoryRefTarget[];
  readonly scope: HistoryScope;
  readonly removableRefKeys: ReadonlySet<string>;
  readonly selectedRefKeys: ReadonlySet<string>;
  readonly selections: readonly HistorySelection[];
}

export function resolveHistoryScope(
  scope: HistoryScope,
  refs: RepositoryRefs,
  activeWorktreePath: string,
  options: { readonly removeMissingSelections?: boolean } = {},
): ResolvedHistoryScope {
  if (scope._tag === "Automatic") {
    const selections = resolveAutomaticHistorySelections(
      refs,
      activeWorktreePath,
    );
    return resolved(
      scope,
      selections,
      resolveAutomaticHistoryRoots(refs, activeWorktreePath),
      refs,
      selections,
    );
  }

  const selections = uniqueSelections(
    scope.selections.filter(
      (selection) =>
        options.removeMissingSelections === false ||
        selectionExists(selection, refs),
    ),
  );
  if (selections.length === 0) {
    return resolveHistoryScope(automaticHistoryScope, refs, activeWorktreePath);
  }
  const reconciled: HistoryScope = { _tag: "Custom", selections };
  return resolved(
    reconciled,
    selections,
    selections.flatMap((selection) =>
      selectionRoots(selection, refs, activeWorktreePath),
    ),
    refs,
    resolveAutomaticHistorySelections(refs, activeWorktreePath),
  );
}

export function toggleHistoryRef(
  scope: HistoryScope,
  target: HistorySelection,
  refs: RepositoryRefs,
  activeWorktreePath: string,
): HistoryScope {
  const current = resolveHistoryScope(scope, refs, activeWorktreePath);
  const targetKey = historyRefKey(target);
  const shown = current.selectedRefKeys.has(targetKey);
  if (shown && !current.removableRefKeys.has(targetKey)) return scope;
  const automatic = resolveAutomaticHistorySelections(refs, activeWorktreePath);
  const kept = current.selections.filter((selection) =>
    target._tag === "AllBranches"
      ? selection._tag === "Commit" || selection._tag === "Tag"
      : !shown || !selectionKeys(selection, refs).includes(targetKey),
  );
  const next = shown
    ? [...(target._tag === "AllBranches" ? automatic : []), ...kept]
    : [...kept, target];
  const keys = new Set(next.map(historyRefKey));
  return next.length === 0 ||
    (keys.size === automatic.length &&
      automatic.every((selection) => keys.has(historyRefKey(selection))))
    ? automaticHistoryScope
    : { _tag: "Custom", selections: next };
}

export function renameHistoryBranch(
  scope: HistoryScope,
  previousName: string,
  name: string,
): HistoryScope {
  if (scope._tag !== "Custom") return scope;
  return {
    _tag: "Custom",
    selections: scope.selections.map((selection) =>
      selection._tag === "LocalBranch" && selection.name === previousName
        ? { ...selection, name }
        : selection,
    ),
  };
}

export function historyRefKey(target: HistorySelection): string {
  switch (target._tag) {
    case "AllBranches":
      return "all-branches";
    case "Commit":
      return `commit\0${target.oid}`;
    case "LocalBranch":
      return `branch\0${target.name}`;
    case "RemoteBranch":
      return `remote-branch\0${target.remote}\0${target.name}`;
    case "Tag":
      return `tag\0${target.name}`;
  }
}

function resolved(
  scope: HistoryScope,
  selections: readonly HistorySelection[],
  roots: readonly RepositoryHistoryRefTarget[],
  refs: RepositoryRefs,
  automatic: readonly HistorySelection[],
): ResolvedHistoryScope {
  const keysOf = (selection: HistorySelection) =>
    selectionKeys(selection, refs);
  const shown = selections.map(keysOf);
  const restored = new Set(automatic.flatMap(keysOf));
  return {
    removableRefKeys: new Set(
      selections
        .map(historyRefKey)
        .filter(
          (key) =>
            !restored.has(key) || shown.some((keys) => !keys.includes(key)),
        ),
    ),
    roots: uniqueRoots(roots),
    scope,
    selectedRefKeys: new Set(shown.flat()),
    selections,
  };
}

function selectionExists(selection: HistorySelection, refs: RepositoryRefs) {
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

function selectionKeys(selection: HistorySelection, refs: RepositoryRefs) {
  return selectionTargets(selection, refs).map(historyRefKey);
}

function selectionTargets(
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

function selectionRoots(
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

function uniqueSelections(selections: readonly HistorySelection[]) {
  const seen = new Set<string>();
  return selections.filter((selection) => {
    const key = historyRefKey(selection);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueRoots(roots: readonly RepositoryHistoryRefTarget[]) {
  const seen = new Set<string>();
  return roots.filter((root) => {
    const key = `${root.type}\0${root.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

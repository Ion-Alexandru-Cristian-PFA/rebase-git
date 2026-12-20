import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type {
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
  RepositoryRefTarget,
  RepositoryTag,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  resolveAutomaticHistoryRoots,
  resolveAutomaticHistorySelections,
} from "#web/features/commit-graph/scope/automatic-history-scope.ts";

export const automaticHistoryScope = { _tag: "Automatic" } as const;

export type HistorySelection =
  | RepositoryRefTarget
  | { readonly _tag: "Commit"; readonly oid: string };

export type HistoryScope =
  | typeof automaticHistoryScope
  | {
      readonly _tag: "Custom";
      readonly selections: readonly HistorySelection[];
    };

export interface ResolvedHistoryScope {
  readonly roots: readonly RepositoryHistoryRefTarget[];
  readonly scope: HistoryScope;
  readonly selectedRefKeys: ReadonlySet<string>;
  readonly selections: readonly HistorySelection[];
}

interface RefIndex {
  readonly branch: (name: string) => LocalBranch | undefined;
  readonly remoteBranch: (
    remote: string,
    name: string,
  ) => RemoteBranch | undefined;
  readonly tag: (name: string) => RepositoryTag | undefined;
  readonly tracking: (upstream: string) => readonly LocalBranch[];
}

export function resolveHistoryScope(
  scope: HistoryScope,
  refs: RepositoryRefs,
  activeWorktreePath: string,
  options: { readonly removeMissingSelections?: boolean } = {},
): ResolvedHistoryScope {
  const index = indexRefs(refs);
  if (scope._tag === "Automatic") {
    const selections = resolveAutomaticHistorySelections(
      refs,
      activeWorktreePath,
    );
    return resolved(
      scope,
      selections,
      resolveAutomaticHistoryRoots(refs, activeWorktreePath),
      index,
    );
  }

  const selections = uniqueSelections(
    scope.selections.filter(
      (selection) =>
        options.removeMissingSelections === false ||
        selectionExists(selection, index),
    ),
  );
  if (selections.length === 0) {
    return resolveHistoryScope(automaticHistoryScope, refs, activeWorktreePath);
  }
  const reconciled: HistoryScope = { _tag: "Custom", selections };
  return resolved(
    reconciled,
    selections,
    selections.flatMap((selection) => selectionRoots(selection, index)),
    index,
  );
}

export function toggleHistoryRef(
  scope: HistoryScope,
  target: HistorySelection,
  refs: RepositoryRefs,
  activeWorktreePath: string,
): HistoryScope {
  const index = indexRefs(refs);
  const current = resolveHistoryScope(scope, refs, activeWorktreePath);
  const targetKey = historyRefKey(target);
  const retained = current.selections.filter(
    (selection) =>
      !selectionTargets(selection, index).some(
        (candidate) => historyRefKey(candidate) === targetKey,
      ),
  );
  const next =
    retained.length === current.selections.length
      ? [...current.selections, target]
      : retained;
  const automatic = resolveAutomaticHistorySelections(refs, activeWorktreePath);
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

function indexRefs(refs: RepositoryRefs): RefIndex {
  const branches = lazy(
    () => new Map(refs.branches.map((branch) => [branch.name, branch])),
  );
  const remoteBranches = lazy(
    () =>
      new Map(
        refs.remoteBranches.map((branch) => [
          `${branch.remote}\0${branch.name}`,
          branch,
        ]),
      ),
  );
  const tags = lazy(() => new Map(refs.tags.map((tag) => [tag.name, tag])));
  const tracking = lazy(() => {
    const byUpstream = new Map<string, LocalBranch[]>();
    for (const branch of refs.branches) {
      const name = branch.upstream?.name;
      if (name !== undefined)
        byUpstream.set(name, [...(byUpstream.get(name) ?? []), branch]);
    }
    return byUpstream;
  });
  return {
    branch: (name) => branches().get(name),
    remoteBranch: (remote, name) => remoteBranches().get(`${remote}\0${name}`),
    tag: (name) => tags().get(name),
    tracking: (upstream) => tracking().get(upstream) ?? [],
  };
}

function lazy<T>(create: () => T) {
  let value: T | undefined;
  return () => {
    value ??= create();
    return value;
  };
}

function resolved(
  scope: HistoryScope,
  selections: readonly HistorySelection[],
  roots: readonly RepositoryHistoryRefTarget[],
  index: RefIndex,
): ResolvedHistoryScope {
  return {
    roots: uniqueRoots(roots),
    scope,
    selectedRefKeys: new Set(
      selections.flatMap((selection) =>
        selectionTargets(selection, index).map(historyRefKey),
      ),
    ),
    selections,
  };
}

function selectionExists(selection: HistorySelection, index: RefIndex) {
  switch (selection._tag) {
    case "Commit":
      return true;
    case "LocalBranch":
      return index.branch(selection.name) !== undefined;
    case "RemoteBranch":
      return index.remoteBranch(selection.remote, selection.name) !== undefined;
    case "Tag":
      return index.tag(selection.name) !== undefined;
  }
}

function selectionTargets(
  selection: HistorySelection,
  index: RefIndex,
): readonly HistorySelection[] {
  switch (selection._tag) {
    case "Commit":
      return [selection];
    case "LocalBranch": {
      const branch = index.branch(selection.name);
      const upstream = findUpstream(branch, index);
      return upstream === undefined
        ? [selection]
        : [selection, upstream.target];
    }
    case "RemoteBranch":
      return [
        selection,
        ...trackingBranches(selection, index).map(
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
  index: RefIndex,
): readonly RepositoryHistoryRefTarget[] {
  switch (selection._tag) {
    case "Commit":
      return [
        { name: selection.oid.slice(0, 7), oid: selection.oid, type: "commit" },
      ];
    case "LocalBranch": {
      const branch = index.branch(selection.name);
      if (branch === undefined) return [];
      return [branchRoot(branch), findUpstream(branch, index)?.root].filter(
        isDefined,
      );
    }
    case "RemoteBranch": {
      const remoteBranch = index.remoteBranch(selection.remote, selection.name);
      return [
        remoteBranch?.target === undefined
          ? undefined
          : {
              name: `${remoteBranch.remote}/${remoteBranch.name}`,
              oid: remoteBranch.target,
              type: "remote-branch" as const,
            },
        ...trackingBranches(selection, index).map(branchRoot),
      ].filter(isDefined);
    }
    case "Tag": {
      const tag = index.tag(selection.name);
      return tag?.target === undefined
        ? []
        : [{ name: tag.name, oid: tag.target, type: "tag" }];
    }
  }
}

function trackingBranches(
  selection: Extract<RepositoryRefTarget, { readonly _tag: "RemoteBranch" }>,
  index: RefIndex,
) {
  return index.tracking(`${selection.remote}/${selection.name}`);
}

function findUpstream(branch: LocalBranch | undefined, index: RefIndex) {
  if (branch?.upstream === undefined) return undefined;
  const separator = branch.upstream.name.indexOf("/");
  if (separator <= 0 || separator === branch.upstream.name.length - 1) {
    return undefined;
  }
  const remote = branch.upstream.name.slice(0, separator);
  const name = branch.upstream.name.slice(separator + 1);
  const upstream = index.remoteBranch(remote, name);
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

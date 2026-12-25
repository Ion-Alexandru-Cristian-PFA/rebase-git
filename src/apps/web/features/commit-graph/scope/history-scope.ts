import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type {
  RepositoryRefs,
  RevisionTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  resolveAutomaticHistoryRoots,
  resolveAutomaticHistorySelections,
} from "#web/features/commit-graph/scope/automatic-history-scope.ts";
import {
  selectionExists,
  selectionRoots,
  selectionTargets,
} from "#web/features/commit-graph/scope/selection-refs.ts";

export const automaticHistoryScope = { _tag: "Automatic" } as const;

export const allBranches = { _tag: "AllBranches" } as const;

export type HistorySelection = RevisionTarget | typeof allBranches;

export type HistoryScope =
  | typeof automaticHistoryScope
  | {
      readonly _tag: "Custom";
      readonly selections: readonly HistorySelection[];
      readonly hiddenBranch?: string;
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
  options: {
    readonly removeMissingSelections?: boolean;
    readonly revealed?: HistorySelection | undefined;
    readonly mergedBranch?: string | null | undefined;
  } = {},
): ResolvedHistoryScope {
  const saved = resolveSavedScope(scope, refs, activeWorktreePath, options);
  const merged = mergedSelection(options.mergedBranch, refs);
  const added = uniqueSelections(
    [
      hiddenCurrentBranch(saved, refs, activeWorktreePath),
      options.revealed,
      merged,
    ].filter((selection) => selection !== undefined),
  ).filter(
    (selection) =>
      selectionExists(selection, refs) &&
      !saved.selectedRefKeys.has(historyRefKey(selection)),
  );
  return {
    ...saved,
    roots: uniqueRoots([
      ...resolveAutomaticHistoryRoots(refs, activeWorktreePath).filter(
        ({ type }) => type === "head",
      ),
      ...saved.roots,
      ...added.flatMap((selection) =>
        selectionRoots(selection, refs, activeWorktreePath),
      ),
    ]),
    selections: [...saved.selections, ...added],
    removableRefKeys: new Set([
      ...saved.removableRefKeys,
      ...added.filter((selection) => selection !== merged).map(historyRefKey),
    ]),
    selectedRefKeys: new Set([
      ...saved.selectedRefKeys,
      ...added.flatMap((selection) => selectionKeys(selection, refs)),
    ]),
  };
}

function mergedSelection(
  name: string | null | undefined,
  refs: RepositoryRefs,
): HistorySelection | undefined {
  if (name == null) return undefined;
  if (refs.branches.some((branch) => branch.name === name))
    return { _tag: "LocalBranch", name };
  const branch = refs.remoteBranches.find(
    (candidate) => `${candidate.remote}/${candidate.name}` === name,
  );
  return (
    branch && { _tag: "RemoteBranch", name: branch.name, remote: branch.remote }
  );
}

function hiddenCurrentBranch(
  { scope, selectedRefKeys }: ResolvedHistoryScope,
  refs: RepositoryRefs,
  activeWorktreePath: string,
): HistorySelection | undefined {
  const branch = currentBranch(refs, activeWorktreePath);
  return branch === undefined ||
    scope._tag !== "Custom" ||
    scope.hiddenBranch === branch.name ||
    selectedRefKeys.has(historyRefKey(branch))
    ? undefined
    : branch;
}

function currentBranch(refs: RepositoryRefs, activeWorktreePath: string) {
  const name = refs.worktrees.find(({ path }) => path === activeWorktreePath)
    ?.head.branch;
  return name === undefined
    ? undefined
    : ({ _tag: "LocalBranch", name } as const);
}

function resolveSavedScope(
  scope: HistoryScope,
  refs: RepositoryRefs,
  activeWorktreePath: string,
  options: { readonly removeMissingSelections?: boolean },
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
    return resolveSavedScope(
      automaticHistoryScope,
      refs,
      activeWorktreePath,
      {},
    );
  }
  const reconciled: HistoryScope = { ...scope, selections };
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
  const current = resolveSavedScope(scope, refs, activeWorktreePath, {});
  const targetKey = historyRefKey(target);
  const branch = currentBranch(refs, activeWorktreePath);
  const added = hiddenCurrentBranch(current, refs, activeWorktreePath);
  if (
    scope._tag === "Custom" &&
    branch !== undefined &&
    added !== undefined &&
    showsHistoryRef(added, target, refs)
  )
    return { ...scope, hiddenBranch: branch.name };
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
  if (
    next.length === 0 ||
    (keys.size === automatic.length &&
      automatic.every((selection) => keys.has(historyRefKey(selection))))
  )
    return automaticHistoryScope;
  const removed =
    branch !== undefined &&
    current.selectedRefKeys.has(historyRefKey(branch)) &&
    !next.some((selection) => showsHistoryRef(selection, branch, refs));
  const hiddenBranch = removed
    ? branch.name
    : scope._tag === "Custom"
      ? scope.hiddenBranch
      : undefined;
  return {
    _tag: "Custom",
    selections: next,
    ...(hiddenBranch === undefined ? {} : { hiddenBranch }),
  };
}

export function showsHistoryRef(
  selection: HistorySelection,
  target: HistorySelection,
  refs: RepositoryRefs,
) {
  return selectionKeys(selection, refs).includes(historyRefKey(target));
}

export function renameHistoryBranch(
  scope: HistoryScope,
  previousName: string,
  name: string,
): HistoryScope {
  if (scope._tag !== "Custom") return scope;
  return {
    ...scope,
    selections: scope.selections.map((selection) =>
      renameSelection(selection, previousName, name),
    ),
    ...(scope.hiddenBranch === previousName ? { hiddenBranch: name } : {}),
  };
}

export function renameSelection(
  selection: HistorySelection,
  previousName: string,
  name: string,
): HistorySelection {
  return selection._tag === "LocalBranch" && selection.name === previousName
    ? { ...selection, name }
    : selection;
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

function selectionKeys(selection: HistorySelection, refs: RepositoryRefs) {
  return selectionTargets(selection, refs).map(historyRefKey);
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

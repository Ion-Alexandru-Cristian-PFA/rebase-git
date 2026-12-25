import {
  automaticHistoryScope,
  type HistoryScope,
  type HistorySelection,
  historyRefKey,
  renameHistoryBranch,
  renameSelection,
  resolveHistoryScope,
  showsHistoryRef,
  toggleHistoryRef,
} from "#web/features/commit-graph/scope/history-scope.ts";
import { useOperation } from "#web/features/operation-recovery/use-operation.ts";
import type { RepositoryRefsRead } from "#web/features/refs/repository-refs.ts";
import {
  type RepositoryScope,
  useWorktreeState,
} from "#web/platform/query/repository-scope.tsx";
import { useStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export function useHistoryScope(
  environmentId: string,
  scope: RepositoryScope,
  { refs, restored: refsRestored }: RepositoryRefsRead,
) {
  const { logicalRepositoryId, worktreePath: activeWorktreePath } = scope;
  const mergedBranch = useOperation(scope).data?.mergedBranch;
  const store = useStoredStore(
    `rebase:history-filter:v1:${environmentId}:${logicalRepositoryId}`,
    decodeScope,
  );
  const historyScope = useStore(store);
  const [revealed, reveal] = useWorktreeState<HistorySelection>();
  const resolvedScope =
    refs === undefined
      ? undefined
      : resolveHistoryScope(historyScope, refs, activeWorktreePath, {
          removeMissingSelections: !refsRestored,
          revealed,
          mergedBranch,
        });
  const renameBranch = (branch: {
    readonly name: string;
    readonly newName: string;
  }) => {
    store.set(
      renameHistoryBranch(store.getSnapshot(), branch.name, branch.newName),
    );
    if (revealed !== undefined)
      reveal(renameSelection(revealed, branch.name, branch.newName));
  };
  const toggleRef = (target: HistorySelection) => {
    if (refs === undefined) return;
    if (
      revealed !== undefined &&
      (target._tag === "AllBranches" || showsHistoryRef(revealed, target, refs))
    ) {
      reveal(undefined);
      const { selectedRefKeys } = resolveHistoryScope(
        historyScope,
        refs,
        activeWorktreePath,
      );
      if (
        target._tag !== "AllBranches" &&
        !selectedRefKeys.has(historyRefKey(target))
      )
        return;
    }
    store.set(
      resolveHistoryScope(
        toggleHistoryRef(historyScope, target, refs, activeWorktreePath),
        refs,
        activeWorktreePath,
      ).scope,
    );
  };
  const reset = () => {
    reveal(undefined);
    store.set(automaticHistoryScope);
  };
  return {
    renameBranch,
    resolvedScope,
    toggleRef,
    reveal,
    reset: resolvedScope?.scope._tag === "Custom" ? reset : undefined,
  };
}

export type WorkspaceHistoryScope = ReturnType<typeof useHistoryScope>;

function decodeScope(saved: unknown): HistoryScope {
  if (
    !isRecord(saved) ||
    saved._tag !== "Custom" ||
    !Array.isArray(saved.selections) ||
    saved.selections.length === 0 ||
    !saved.selections.every(isHistorySelection)
  ) {
    return automaticHistoryScope;
  }
  return {
    _tag: "Custom",
    selections: saved.selections,
    ...(isNonEmptyString(saved.hiddenBranch)
      ? { hiddenBranch: saved.hiddenBranch }
      : {}),
  };
}

function isHistorySelection(value: unknown): value is HistorySelection {
  if (!isRecord(value)) return false;
  if (value._tag === "AllBranches") return true;
  if (value._tag === "Commit")
    return typeof value.oid === "string" && /^[0-9a-f]{40,64}$/.test(value.oid);
  if (!isNonEmptyString(value.name)) return false;
  if (value._tag === "LocalBranch" || value._tag === "Tag") return true;
  return value._tag === "RemoteBranch" && isNonEmptyString(value.remote);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 1_024;
}

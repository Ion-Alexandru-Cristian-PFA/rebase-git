import {
  focusManager,
  type Query,
  type QueryClient,
} from "@tanstack/react-query";
import type { RepositoryChangeKind } from "#contracts/environment-connection/environment-rpc.contract.ts";
import type { EnvironmentQueryMeta } from "#web/platform/query/environment-query-meta.ts";

export interface EnvironmentInvalidation {
  readonly changed: (
    repositoryIds?: readonly string[],
    kind?: RepositoryChangeKind,
  ) => void;
}

export function createEnvironmentInvalidation(
  queryClient: QueryClient,
): EnvironmentInvalidation & { readonly close: () => void } {
  const cache = queryClient.getQueryCache();
  const changedWhileFetching = new WeakSet<Query>();
  cache.subscribe(({ query }) => {
    if (
      query.state.fetchStatus === "fetching" ||
      !changedWhileFetching.delete(query)
    )
      return;
    void queryClient.invalidateQueries(
      { queryKey: query.queryKey, exact: true },
      { cancelRefetch: false },
    );
  });
  const invalidate = (predicate: (query: Query) => boolean) => {
    for (const query of cache.findAll({ predicate, fetchStatus: "fetching" }))
      changedWhileFetching.add(query);
    void queryClient.invalidateQueries({ predicate }, { cancelRefetch: false });
  };
  const stopFocus = focusManager.subscribe((focused) => {
    if (focused) invalidate((query) => query.meta?.changes === "focus");
  });
  return {
    changed: (repositoryIds, kind) => {
      if (kind === "Worktree" && !focusManager.isFocused()) return;
      invalidate((query) =>
        invalidatedByChange(query.meta, repositoryIds, kind),
      );
    },
    close: stopFocus,
  };
}

const separateChanges: Partial<
  Record<RepositoryChangeKind, EnvironmentQueryMeta["changes"]>
> = {
  Terminals: "terminals",
  GitInstallation: "git-installation",
  CliUpdates: "cli-updates",
};

export function invalidatedByChange(
  meta: EnvironmentQueryMeta | undefined,
  repositoryIds?: readonly string[],
  kind?: RepositoryChangeKind,
) {
  if (meta === undefined || meta.changes === "none" || meta.changes === "focus")
    return false;
  const separate = kind && separateChanges[kind];
  if (
    separate !== meta.changes &&
    (separate !== undefined ||
      Object.values(separateChanges).includes(meta.changes))
  )
    return kind === undefined && repositoryIds === undefined;
  if (kind === "Worktree" && meta.changes !== "worktree") return false;
  if (kind === "Index" && meta.changes === "refs") return false;
  return (
    repositoryIds === undefined ||
    (meta.repositoryId !== null && repositoryIds.includes(meta.repositoryId))
  );
}

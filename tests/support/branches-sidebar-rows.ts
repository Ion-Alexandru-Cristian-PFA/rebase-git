import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { RepositoryStash } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  type BranchesSidebarScope,
  type BranchesSidebarTreeOptions,
  buildBranchesSidebarRows,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";

export function sidebarRows(
  refs: RepositoryRefs,
  activeWorktreePath: string,
  expandedSections: ReadonlySet<string>,
  query: string,
  scope: BranchesSidebarScope = "all",
  tree: BranchesSidebarTreeOptions = { view: "linear", folders: new Map() },
  stashes: readonly RepositoryStash[] = [],
) {
  return buildBranchesSidebarRows(
    refs,
    activeWorktreePath,
    expandedSections,
    query,
    scope,
    tree,
    stashes,
  );
}

import type { JSX } from "react";
import { Button } from "#web/components/ui/button.tsx";
import type { BranchesSidebarRow } from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import type { RepositoryRefsRead } from "#web/features/refs/repository-refs.ts";

export function SidebarStatus({
  query,
  repositoryRefs,
  rows,
}: {
  readonly query: string;
  readonly repositoryRefs: RepositoryRefsRead;
  readonly rows: readonly BranchesSidebarRow[];
}): JSX.Element | null {
  if (repositoryRefs.error !== null) {
    return (
      <div className="px-2 py-3 text-meta text-destructive" role="alert">
        <p>{repositoryRefs.error}</p>
        <Button
          className="mt-2"
          onClick={repositoryRefs.retry}
          size="xs"
          variant="outline"
        >
          Retry
        </Button>
      </div>
    );
  }
  if (repositoryRefs.refs === undefined) {
    return (
      <p className="px-2 py-3 text-meta text-muted-foreground" role="status">
        {repositoryRefs.loading ? "Loading branches…" : "No project selected."}
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="px-2 py-3 text-meta text-muted-foreground" role="status">
        {query.trim() === "" ? "No branches or tags." : "No matching branches"}
      </p>
    );
  }
  return null;
}

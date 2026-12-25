import {
  IconChevronRight,
  IconFolder,
  IconPlayerPauseFilled,
} from "@tabler/icons-react";
import { useState } from "react";
import type { RepositoryCatalogEntry } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#web/components/ui/popover.tsx";
import { pausedLabel } from "#web/features/operation-recovery/operation-messages.ts";
import { useOpenWorktreePanel } from "#web/features/workspace-panel/api.ts";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

export function ProjectOperations({
  repository,
  onOpen,
  collapsed = false,
}: {
  readonly repository: Pick<
    RepositoryCatalogEntry,
    "id" | "logicalRepositoryId" | "name"
  >;
  readonly onOpen: (worktreePath: string) => void;
  readonly collapsed?: boolean;
}) {
  const { connected } = useEnvironment();
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const openPanel = useOpenWorktreePanel(repository);
  const { id, name } = repository;
  const paused = usePausedOperations(id);
  const operations = paused.data;
  if (!connected || paused.isError || !operations?.length) {
    if (open) setOpen(false);
    return null;
  }
  const label = `Paused Git operations in ${name}`;
  function select(worktreePath: string) {
    openPanel(worktreePath, { type: "open", kind: "changes" });
    setOpen(false);
    onOpen(worktreePath);
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setChecking(true);
          void paused
            .refetch({ cancelRefetch: false })
            .finally(() => setChecking(false));
        }
      }}
    >
      <PopoverTrigger
        aria-label={label}
        className={`absolute focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${collapsed ? "-top-1 -right-0.5 grid size-4.5 place-items-center rounded-full bg-popover text-warning ring-1 ring-border" : "left-2.5 size-7.5 rounded-control"}`}
      >
        {collapsed ? (
          <IconPlayerPauseFilled aria-hidden="true" className="size-3" />
        ) : null}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={label}
        className="max-h-80 w-72 max-w-[90vw] overflow-y-auto p-1"
      >
        <p className="truncate px-2 py-1.5 text-meta font-medium text-muted-foreground">
          {name}
        </p>
        {operations.map(({ worktreePath, kind, conflicts }) => {
          const folder = worktreeName(worktreePath);
          const duplicate = operations.some(
            (other) =>
              other.worktreePath !== worktreePath &&
              worktreeName(other.worktreePath) === folder,
          );
          return (
            <button
              key={worktreePath}
              type="button"
              disabled={checking}
              onClick={() => select(worktreePath)}
              className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-body hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
            >
              <IconFolder aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {duplicate ? worktreePath : folder}
                <span className="flex items-center gap-1.5 text-meta text-warning">
                  <span className="size-1.5 rounded-full bg-current" />
                  {pausedLabel({ kind, conflicts })}
                </span>
              </span>
              <IconChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

export function PausedOperation({
  repositoryId,
}: {
  readonly repositoryId: string;
}) {
  const { connected } = useEnvironment();
  const { data, isError } = usePausedOperations(repositoryId);
  const [operation, ...others] = data ?? [];
  if (!connected || isError || operation === undefined) return null;
  return (
    <span className="shrink-0 text-meta text-warning max-[650px]:ml-2">
      {others.length === 0
        ? pausedLabel(operation)
        : `${others.length + 1} paused operations`}
    </span>
  );
}

function usePausedOperations(repositoryId: string) {
  return useEnvironmentQuery(
    RepositoryOperationsApi.paused,
    { repositoryId },
    { changes: "index", staleTime: 0, refetchOnWindowFocus: "always" },
  );
}

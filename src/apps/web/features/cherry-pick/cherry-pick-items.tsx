import { IconChevronRight } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import type { CherryPickResult } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSubmenu,
  ContextMenuSubmenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import type { RepositoryScope } from "#web/platform/query/repository-scope.tsx";

export interface CherryPickPlan {
  readonly commits: readonly RepositoryCommit[];
  readonly merge: RepositoryCommit | undefined;
  readonly merges: number;
  readonly parents: readonly RepositoryCommit[];
  readonly includedIn: string | undefined;
}

export type CherryPickRun = (
  result: CherryPickResult,
  mainline: number | null,
) => void;

export function CherryPickItems({
  plan,
  repository,
  staged,
  run,
}: {
  readonly plan: CherryPickPlan;
  readonly repository: RepositoryScope;
  readonly staged: boolean;
  readonly run: CherryPickRun;
}) {
  return (
    <>
      <ol
        aria-label="Cherry-pick order"
        className="max-h-64 overflow-y-auto px-1 pb-1"
      >
        {plan.commits.map((commit, index) => (
          <li
            key={commit.oid}
            className="flex h-6 min-w-0 items-center gap-2 px-1 text-meta"
          >
            <span className="w-4 shrink-0 text-right font-mono text-muted-foreground">
              {index + 1}
            </span>
            <span className="shrink-0 font-mono text-muted-foreground">
              {commit.oid.slice(0, 8)}
            </span>
            <span className="truncate">{commit.subject}</span>
          </li>
        ))}
      </ol>
      <ContextMenuSeparator />
      <ResultItem
        label="Commit"
        reason={undefined}
        plan={plan}
        repository={repository}
        run={(mainline) => run("commit", mainline)}
      />
      <ResultItem
        label="Stage without committing"
        reason={staged ? "Staged changes" : undefined}
        plan={plan}
        repository={repository}
        run={(mainline) => run("stage", mainline)}
      />
    </>
  );
}

export function ResultItem({
  label,
  reason,
  plan,
  repository,
  run,
}: {
  readonly label: string;
  readonly reason: string | undefined;
  readonly plan: CherryPickPlan;
  readonly repository: RepositoryScope;
  readonly run: (mainline: number | null) => void;
}) {
  const { merge } = plan;
  if (merge === undefined || reason !== undefined)
    return (
      <ContextMenuItem
        disabled={reason !== undefined}
        onClick={() => run(null)}
      >
        <span className="flex-1">{label}</span>
        {reason === undefined ? null : (
          <span className="text-meta text-muted-foreground">{reason}</span>
        )}
      </ContextMenuItem>
    );
  return (
    <ContextMenuSubmenu>
      <ContextMenuSubmenuTrigger>
        <span className="flex-1">{label}</span>
        <IconChevronRight
          aria-hidden="true"
          className="size-3.5 text-muted-foreground"
        />
      </ContextMenuSubmenuTrigger>
      <ContextMenuContent submenu className="w-80">
        <p className="mb-1 truncate border-border border-b px-2 pt-1 pb-1.5 font-mono text-meta text-muted-foreground">
          Merge {merge.oid.slice(0, 8)} relative to
        </p>
        {merge.parents.map((parent, index) => (
          <ParentItem
            key={parent}
            merge={merge.oid}
            parent={parent}
            subject={plan.parents.find(({ oid }) => oid === parent)?.subject}
            reason={
              index > 0 && plan.commits.length > 1
                ? `Only the merge has parent ${index + 1}`
                : undefined
            }
            repository={repository}
            onClick={() => run(index + 1)}
          />
        ))}
      </ContextMenuContent>
    </ContextMenuSubmenu>
  );
}

function ParentItem({
  merge,
  parent,
  subject,
  reason,
  repository,
  onClick,
}: {
  readonly merge: string;
  readonly parent: string;
  readonly subject: string | undefined;
  readonly reason: string | undefined;
  readonly repository: RepositoryScope;
  readonly onClick: () => void;
}) {
  const inspection = useEnvironmentQuery(
    CommitInspectionApi.inspect,
    reason === undefined
      ? {
          repositoryId: repository.repositoryId,
          worktreePath: repository.worktreePath,
          oid: merge,
          parentOid: parent,
        }
      : skipToken,
    { changes: "none" },
  );
  const files = inspection.data?.files;
  return (
    <ContextMenuItem disabled={reason !== undefined} onClick={onClick}>
      <span className="shrink-0 font-mono text-meta text-muted-foreground">
        {parent.slice(0, 8)}
      </span>
      <span className="min-w-0 flex-1 truncate">{subject}</span>
      <span className="shrink-0 text-meta text-muted-foreground">
        {reason ??
          (files === undefined
            ? ""
            : files.length === 1
              ? files[0]?.path.split("/").at(-1)
              : `${files.length} files`)}
      </span>
    </ContextMenuItem>
  );
}

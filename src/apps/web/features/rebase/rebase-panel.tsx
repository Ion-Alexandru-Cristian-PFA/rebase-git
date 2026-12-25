import {
  IconCheck,
  IconCircle,
  IconCircleFilled,
  IconMinus,
} from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import type { RebaseStep } from "#contracts/repository-operations/repository-operations.contract.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { OperationHeader } from "#web/features/operation-recovery/operation-controls.tsx";
import { useOperation } from "#web/features/operation-recovery/use-operation.ts";
import { PlanEditor } from "#web/features/rebase/plan-editor.tsx";
import { actionColors } from "#web/features/rebase/plan-list.tsx";
import {
  folds,
  isRebasePlanTarget,
  type PlanHistory,
} from "#web/features/rebase/rebase-plan.ts";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";
import { cn } from "#web/lib/utils.ts";
import {
  type RepositoryScope,
  RepositoryScopeProvider,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

interface RebasePanelProps {
  readonly history?: PlanHistory;
  readonly onClose?: () => void;
}

export function RebasePanel(props: RebasePanelProps) {
  const active = useRepositoryScope();
  const own = usePanelFeature()?.scope;
  if (active === undefined || own === undefined) return null;
  const scope = {
    ...active,
    repositoryId: own.repositoryId,
    logicalRepositoryId: own.logicalRepositoryId,
    worktreePath: own.worktreePath,
  };
  return (
    <RepositoryScopeProvider scope={scope}>
      <WorktreeRebase scope={scope} {...props} />
    </RepositoryScopeProvider>
  );
}

function WorktreeRebase({
  scope,
  history,
  onClose = () => undefined,
}: RebasePanelProps & { readonly scope: RepositoryScope }) {
  const newUi = useNewUi();
  const feature = usePanelFeature();
  const operation = useOperation(scope).data;
  const running = operation?.kind === "rebase" && operation.steps !== null;
  const shown = useRef(false);
  useEffect(() => {
    if (running) shown.current = true;
    else if (shown.current && operation?.kind === "idle") {
      shown.current = false;
      onClose();
    }
  }, [running, operation?.kind, onClose]);
  const head = useActiveHead();
  const target = isRebasePlanTarget(feature?.input) ? feature.input : undefined;
  return (
    <section
      aria-label="Interactive rebase"
      tabIndex={-1}
      className="outline-none flex h-full min-h-0 flex-col bg-background text-body"
    >
      {newUi ? null : <OperationHeader scope={scope} />}
      {running ? (
        <RebaseProgress steps={operation.steps ?? []} />
      ) : target === undefined || head === undefined ? null : (
        <PlanEditor
          key={`${target.id}:${head.commit}`}
          scope={scope}
          history={history}
          head={head}
          target={target}
          close={onClose}
        />
      )}
    </section>
  );
}

function RebaseProgress({ steps }: { readonly steps: readonly RebaseStep[] }) {
  const newestFirst = [...steps].reverse();
  const current = newestFirst.findIndex((step) => step.done);
  return (
    <ol aria-label="Plan" className="min-h-0 flex-1 overflow-auto py-1">
      {newestFirst.map((step, index) => {
        const state =
          index === current
            ? "current"
            : step.done
              ? "done"
              : step.action === "drop"
                ? "dropped"
                : "pending";
        return (
          <li
            key={step.commit}
            aria-current={state === "current" ? "step" : undefined}
            className={cn(
              "flex h-7 items-center gap-2 px-3 whitespace-nowrap",
              state === "current" && "bg-accent",
              (state === "pending" || state === "dropped") && "opacity-60",
              folds(step.action) && "pl-8",
            )}
          >
            <StepIcon state={state} />
            <span
              className={cn(
                "w-12 shrink-0 font-mono text-badge",
                actionColors[step.action],
              )}
            >
              {step.action}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                step.action === "drop" && "line-through",
              )}
            >
              {step.subject || step.commit.slice(0, 8)}
            </span>
            <span className="font-mono text-badge text-muted-foreground">
              {step.commit.slice(0, 8)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function StepIcon({
  state,
}: {
  readonly state: "current" | "done" | "dropped" | "pending";
}) {
  const className = "size-3.5 shrink-0";
  if (state === "done")
    return (
      <IconCheck aria-label="Done" className={cn(className, "text-success")} />
    );
  if (state === "current")
    return (
      <IconCircleFilled
        aria-label="Stopped here"
        className={cn(className, "text-warning")}
      />
    );
  if (state === "dropped")
    return <IconMinus aria-label="Dropped" className={className} />;
  return <IconCircle aria-label="Pending" className={className} />;
}

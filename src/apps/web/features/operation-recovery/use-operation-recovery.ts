import { useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type {
  MovedHead,
  OperationAction,
  RepositoryOperation,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  useOperationAction,
  useWorktreeOperation,
} from "#web/features/operation-recovery/use-operation.ts";
import { useOpenChanges } from "#web/features/working-changes/show-change.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import type {
  Command,
  CommandResult,
} from "#web/platform/query/use-command.ts";

export interface OperationRecoveryState {
  readonly operation: RepositoryOperation | null;
  readonly connected: boolean;
  readonly checking: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly completed: CompletedOperation | null;
}

interface CompletedOperation {
  readonly operation: RepositoryOperation;
  readonly action: OperationAction;
  readonly moved: MovedHead | undefined;
}

type ExecuteRoute = typeof RepositoryOperationsApi.execute;

const movedOn = {
  OperationFailed: () =>
    "The changes moved on. Review them, then continue again.",
};

const headerPhases: ReadonlySet<RepositoryOperation["phase"]> = new Set([
  "conflicts",
  "ready",
  "empty",
  "edit",
]);

export function showsOperationHeader(state: OperationRecoveryState) {
  return (
    state.connected &&
    state.operation !== null &&
    headerPhases.has(state.operation.phase)
  );
}

export function useOperationRecovery(
  scope: WorktreeScope | undefined,
  options: { readonly polling?: boolean } = {},
) {
  const repository = useRepositoryScope();
  const status = useWorktreeOperation(
    scope,
    options.polling ? "poll" : "recovery",
  );
  const matched = status === null ? undefined : scope;
  const action = useOperationAction(matched);
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const openChanges = useOpenChanges();
  const finished = lastExecution(action, matched);
  const [retrying, setRetrying] = useState(false);
  const [observed, setObserved] = useState<RepositoryOperation | null>(null);
  const [forgotten, setForgotten] = useState(0);
  const operation = status?.revalidating ? null : (status?.operation ?? null);
  if (operation !== null && operation.kind !== "idle") {
    if (operation !== observed) setObserved(operation);
    if (finished !== null && finished.submittedAt > forgotten)
      setForgotten(finished.submittedAt);
  }
  const connected = status !== null && (repository?.connected ?? false);
  const busy = (status?.busy ?? false) || retrying;

  const report = (
    choice: OperationAction,
    result: CommandResult<ExecuteRoute>,
    messages: Parameters<typeof errorToast.failure>[2] = {},
  ) => {
    errorToast.failure(choice, result, messages);
    if (result._tag !== "Ok") return;
    statusToast.close("continue");
    statusToast.close("skip");
    statusToast.close("abort");
    if (result.value.stashKept)
      statusToast.warning(
        choice,
        "Your uncommitted edits conflict",
        "A copy is saved in Stashes.",
        openChanges(),
      );
  };
  const execute = (choice: OperationAction, revision: string) => {
    if (
      matched === undefined ||
      status === null ||
      busy ||
      status.checking ||
      !connected ||
      operation === null ||
      !allows(operation, choice)
    )
      return;
    const continueFresh = async (stale: CommandResult<ExecuteRoute>) => {
      setRetrying(true);
      const fresh = await status.read();
      if (fresh?.staged === operation.staged && allows(fresh, choice))
        report(
          choice,
          await action.run({ action: choice, revision: fresh.revision }),
        );
      else if (fresh?.kind !== "idle") report(choice, stale, movedOn);
      setRetrying(false);
    };
    void action.run({ action: choice, revision }).then((result) => {
      if (choice === "continue" && staleRejection(result))
        void continueFresh(result);
      else report(choice, result);
    });
  };

  const state: OperationRecoveryState = {
    operation,
    connected,
    checking: status?.checking ?? true,
    busy,
    error: status?.error ?? null,
    completed:
      operation?.kind === "idle" &&
      observed !== null &&
      finished !== null &&
      finished.submittedAt > forgotten
        ? {
            operation: observed,
            action: finished.action,
            moved: finished.moved,
          }
        : null,
  };
  return {
    state,
    writable: action.canRun,
    execute,
    refresh: () => status?.refresh(),
    dismiss: () => {
      if (finished !== null) setForgotten(finished.submittedAt);
    },
  };
}

function lastExecution(
  action: Command<ExecuteRoute>,
  scope: WorktreeScope | undefined,
) {
  const last = action.lastOk;
  return scope !== undefined && last?.value.kind === "idle"
    ? {
        submittedAt: last.submittedAt,
        action: last.input.action,
        moved: last.value.moved,
      }
    : null;
}

function staleRejection(result: CommandResult<ExecuteRoute>) {
  return result._tag === "Rejected" && result.failure.reason === "Stale";
}

function allows(operation: RepositoryOperation, action: OperationAction) {
  return operation.actions.some(
    (candidate) => candidate.action === action && candidate.enabled,
  );
}

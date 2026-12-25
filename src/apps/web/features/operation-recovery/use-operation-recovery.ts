import { useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type {
  OperationAction,
  RepositoryOperation,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { operationFinished } from "#web/features/operation-recovery/operation-messages.ts";
import {
  movedHeadStays,
  useOperationAction,
  useUndoMove,
  useWorktreeOperation,
} from "#web/features/operation-recovery/use-operation.ts";
import { useOpenChanges } from "#web/features/working-changes/show-change.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import type { CommandResult } from "#web/platform/query/use-command.ts";

export interface OperationRecoveryState {
  readonly operation: RepositoryOperation | null;
  readonly connected: boolean;
  readonly checking: boolean;
  readonly busy: boolean;
  readonly error: string | null;
}

type ExecuteRoute = typeof RepositoryOperationsApi.execute;

const movedOn = {
  OperationFailed: () => "The changes moved on.",
};

const pausedPhases: ReadonlySet<RepositoryOperation["phase"]> = new Set([
  "conflicts",
  "ready",
  "empty",
  "edit",
]);

export function showsOperationHeader(state: OperationRecoveryState) {
  return (
    state.connected && state.operation !== null && isPaused(state.operation)
  );
}

export function isPaused({ phase }: RepositoryOperation) {
  return pausedPhases.has(phase);
}

export function useOperationRecovery(
  scope: WorktreeScope | undefined,
  options: { readonly polling?: boolean; readonly showsHooks?: boolean } = {},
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
  const undoMove = useUndoMove();
  const [retrying, setRetrying] = useState(false);
  const operation = status?.revalidating ? null : (status?.operation ?? null);
  const connected = status !== null && (repository?.connected ?? false);
  const busy = (status?.busy ?? false) || retrying;

  const report = (
    choice: OperationAction,
    ran: RepositoryOperation,
    result: CommandResult<ExecuteRoute>,
    messages: Parameters<typeof errorToast.failure>[2] = {},
  ) => {
    if (!options.showsHooks || hookOutput(result) === undefined)
      errorToast.failure(choice, result, messages);
    if (result._tag !== "Ok") return;
    statusToast.close("continue");
    statusToast.close("skip");
    statusToast.close("abort");
    if (result.value.stashKept)
      statusToast.warning(
        choice,
        "Your uncommitted edits conflict",
        "Saved in Stashes.",
        openChanges(),
      );
    else if (result.value.kind === "idle") {
      const { moved } = result.value;
      const title = operationFinished(ran, choice);
      if (moved === undefined) statusToast.success(choice, title);
      else
        statusToast.undoable(choice, title, {
          run: () => undoMove(moved, "hard"),
          applies: movedHeadStays(moved),
        });
    }
  };
  const execute = (
    choice: OperationAction,
    revision: string,
    message?: string,
  ) => {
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
    const command = {
      action: choice,
      ...(message === undefined ? {} : { message }),
    };
    const continueFresh = async (stale: CommandResult<ExecuteRoute>) => {
      setRetrying(true);
      const fresh = await status.read();
      if (fresh?.staged === operation.staged && allows(fresh, choice))
        report(
          choice,
          fresh,
          await action.run({ ...command, revision: fresh.revision }),
        );
      else if (fresh?.kind !== "idle")
        report(choice, operation, stale, movedOn);
      setRetrying(false);
    };
    void action.run({ ...command, revision }).then((result) => {
      if (choice === "continue" && staleRejection(result))
        void continueFresh(result);
      else report(choice, operation, result);
    });
  };

  const state: OperationRecoveryState = {
    operation,
    connected,
    checking: status?.checking ?? true,
    busy,
    error: status?.error ?? null,
  };
  return {
    state,
    writable: action.canRun,
    execute,
    refresh: () => status?.refresh(),
  };
}

export function hookOutput(result: CommandResult<ExecuteRoute>) {
  return result._tag === "Rejected" && result.failure.reason === "HookFailed"
    ? result.failure.detail
    : undefined;
}

function staleRejection(result: CommandResult<ExecuteRoute>) {
  return result._tag === "Rejected" && result.failure.reason === "Stale";
}

function allows(operation: RepositoryOperation, action: OperationAction) {
  return operation.actions.some(
    (candidate) => candidate.action === action && candidate.enabled,
  );
}

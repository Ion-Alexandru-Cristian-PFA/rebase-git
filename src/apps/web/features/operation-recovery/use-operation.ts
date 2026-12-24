import { skipToken } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import {
  type MovedHead,
  type RepositoryOperation,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { ResetMode } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import type { StillApplies } from "#web/features/notifications/notification-stack.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { operationKindLabel } from "#web/features/operation-recovery/operation-messages.ts";
import { reportCompletion } from "#web/features/operation-recovery/operation-status.tsx";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import { useOpenWorktreePanel } from "#web/features/workspace-panel/api.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  gitMessage,
  rejection,
} from "#web/platform/query/request-failure.ts";
import {
  answer,
  type CommandInput,
  useCommand,
} from "#web/platform/query/use-command.ts";

const operationRefreshMilliseconds = 10_000;

type OperationRead = "observe" | "recovery" | "poll";

export function useOperation(
  scope: WorktreeScope | undefined,
  mode: OperationRead = "observe",
) {
  return useEnvironmentQuery(
    RepositoryOperationsApi.read,
    scope === undefined ? skipToken : operationScope(scope),
    {
      changes: "index",
      refetchOnWindowFocus: "always",
      ...(mode === "observe" ? {} : { staleTime: 0 }),
      ...(mode === "poll"
        ? {
            refetchInterval: (operation) =>
              operation === undefined || operation.kind === "idle"
                ? false
                : operationRefreshMilliseconds,
          }
        : {}),
    },
  );
}

export function useOperationAction(scope: WorktreeScope | undefined) {
  return useCommand(RepositoryOperationsApi.execute, {
    target: scope,
    answers: (operation, input) => [
      answer(RepositoryOperationsApi.read, operationScope(input), operation),
    ],
  });
}

export function useOperationInProgress() {
  const operation = useOperation(useRepositoryScope()).data;
  return operation === undefined || operation.kind === "idle"
    ? undefined
    : `${operationKindLabel(operation.kind)} in progress`;
}

export function useCurrentBranch() {
  const head = useActiveHead();
  const operation = useOperation(useRepositoryScope()).data;
  const rebasing =
    head !== undefined &&
    head.branch === undefined &&
    operation?.kind === "rebase"
      ? (operation.branch ?? undefined)
      : undefined;
  return { name: head?.branch ?? rebasing, rebasing: rebasing !== undefined };
}

export function useUndoMove() {
  const command = useCommand(RepositoryOperationsApi.undo);
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const undoMove = (moved: MovedHead, mode: ResetMode, restored?: () => void) =>
    void command.run({ ...moved, mode }).then((result) => {
      if (result._tag !== "Ok") {
        const failure = rejection(result);
        errorToast.failure(
          "undoMove",
          result,
          {
            OperationFailed: ({ reason, detail, paths = [] }) =>
              reason !== "WouldOverwrite"
                ? gitMessage(detail)
                : paths.length === 1
                  ? `Your changes to ${fileName(paths[0] ?? "")} are in the way.`
                  : "Your changes are in the way.",
          },
          failure?._tag === "OperationFailed" && failure.reason === "Stale"
            ? undefined
            : {
                run: () => undoMove(moved, mode, restored),
                applies: movedHeadStays(moved),
              },
        );
        return;
      }
      restored?.();
      const branch = moved.branch ?? "HEAD";
      const { onUpstream } = result.value;
      statusToast.success(
        "undoMove",
        onUpstream === 0
          ? `Restored ${branch}`
          : `Restored ${branch}. ${onUpstream} undone ${onUpstream === 1 ? "commit is" : "commits are"} still on the remote branch.`,
      );
    });
  return undoMove;
}

export function movedHeadStays({ branch, to }: MovedHead): StillApplies {
  return ({ refs }) => {
    if (branch === null)
      return refs.worktrees.some(
        ({ head }) => head.branch === undefined && head.commit === to,
      );
    const local = refs.branches.find(({ name }) => name === branch);
    return local === undefined ? refs.truncated.branches : local.target === to;
  };
}

export function useOpenConflicts() {
  const scope = useRepositoryScope();
  const open = useOpenWorktreePanel({
    id: scope?.repositoryId ?? "",
    ...(scope === undefined
      ? {}
      : { logicalRepositoryId: scope.logicalRepositoryId }),
  });
  return ({ phase }: RepositoryOperation) => {
    if (scope !== undefined && phase === "conflicts")
      open(scope.worktreePath, { type: "open", kind: "changes" });
  };
}

export function useOperationStart(busy: string) {
  const head = useActiveHead();
  const toast = useStatusToast();
  const inProgress = useOperationInProgress();
  const undoMove = useUndoMove();
  const openConflicts = useOpenConflicts();
  const command = useCommand(RepositoryOperationsApi.start, {
    answers: (value, input) => [
      answer(
        RepositoryOperationsApi.read,
        operationScope(input),
        value.operation,
      ),
    ],
  });
  return {
    head,
    run: async (
      input: Omit<
        CommandInput<typeof RepositoryOperationsApi.start>,
        "expectedBranch"
      > & {
        readonly expectedBranch?: string | null;
      },
      subject?: string,
    ) => {
      const result = await command.run({
        expectedBranch: head?.branch ?? null,
        ...input,
      });
      if (result._tag === "Ok") {
        const { moved, operation } = result.value;
        openConflicts(operation);
        reportCompletion(
          toast,
          input.operation,
          head?.branch ?? "HEAD",
          result.value,
          subject,
          moved && {
            run: () => undoMove(moved, "hard"),
            applies: movedHeadStays(moved),
          },
        );
      }
      return result;
    },
    canRun: command.canRun,
    running: command.running,
    pending: command.latest?.pending
      ? command.latest.input?.operation
      : undefined,
    blocked: inProgress ?? (command.running ? busy : undefined),
  };
}

export function useWorktreeOperation(
  scope: WorktreeScope | undefined,
  mode: OperationRead = "observe",
) {
  const active = useRepositoryScope();
  const matches =
    active !== undefined &&
    scope !== undefined &&
    active.repositoryId === scope.repositoryId &&
    active.worktreePath === scope.worktreePath;
  const matched = matches ? scope : undefined;
  const query = useOperation(matched, mode);
  const disconnectedAt = useDisconnectedAt();
  const busy = useOperationAction(matched).running;
  if (!matches) return null;
  return {
    operation: query.data ?? null,
    revalidating: query.isFetching && !query.isFetchedAfterMount,
    checking:
      query.data === undefined ||
      query.isError ||
      query.dataUpdatedAt <= disconnectedAt,
    busy,
    error: query.isError ? describeFailure(query.error) : null,
    refresh: () => void query.refetch(),
    read: async () => (await query.refetch()).data ?? null,
  };
}

function useDisconnectedAt() {
  const { connected } = useEnvironment();
  const [disconnectedAt, setDisconnectedAt] = useState(0);
  useEffect(() => {
    if (!connected) setDisconnectedAt(Date.now());
  }, [connected]);
  return connected ? disconnectedAt : Number.POSITIVE_INFINITY;
}

function operationScope({
  repositoryId,
  worktreePath,
}: WorktreeScope): WorktreeScope {
  return { repositoryId, worktreePath };
}

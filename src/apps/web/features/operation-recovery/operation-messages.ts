import type {
  OperationAction,
  OperationKind,
  RepositoryOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { OperationRecoveryState } from "#web/features/operation-recovery/use-operation-recovery.ts";

const labels: Record<OperationKind, string> = {
  idle: "Git operation",
  merge: "Merge",
  squash: "Squash",
  rebase: "Rebase",
  "cherry-pick": "Cherry-pick",
  revert: "Revert",
  am: "Patch application",
  unknown: "Unknown Git operation",
};

export function operationLabel(state: OperationRecoveryState) {
  return operationKindLabel(
    state.completed?.operation.kind ?? state.operation?.kind ?? "unknown",
  );
}

export function operationKindLabel(kind: OperationKind) {
  return labels[kind];
}

function completion(
  action: OperationAction,
  { kind, progress }: RepositoryOperation,
) {
  if (action === "abort") return "aborted";
  if (action === "continue") return "completed";
  if ((progress?.total ?? 1) === 1) return "skipped";
  return `completed, ${kind === "am" ? "patch" : "commit"} skipped`;
}

export function operationHeading(state: OperationRecoveryState) {
  const { operation } = state;
  const label = operationLabel(state);
  const progress = operation?.progress
    ? ` · ${operation.progress.current}/${operation.progress.total}`
    : "";
  const conflicts = operation?.unresolvedPaths.length ?? 0;
  const ready = operation?.actions.find(
    (action) => action.action === "continue",
  );
  if (state.completed)
    return `${label} ${completion(state.completed.action, state.completed.operation)}`;
  if (!state.connected) return `${label} · Connection lost`;
  if (state.busy) return `${label} · Working…`;
  if (state.checking) return "Checking Git state…";
  if (operation?.phase === "edit") return `${label} · Edit commit${progress}`;
  if (operation?.phase === "empty")
    return `${label} · Nothing to commit${progress}`;
  if (conflicts)
    return `${label} · ${conflicts} ${conflicts === 1 ? "conflict" : "conflicts"}${progress}`;
  return `${label}${ready?.enabled ? " ready to continue" : " paused"}${progress}`;
}

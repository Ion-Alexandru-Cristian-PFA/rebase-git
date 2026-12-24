import {
  RepositoryReflogApi,
  type ResetDiscardsChanges,
  type ResetMode,
} from "#contracts/repository-reflog/repository-reflog.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import { operationKindLabel } from "#web/features/operation-recovery/operation-messages.ts";
import {
  movedHeadStays,
  useOperation,
  useUndoMove,
} from "#web/features/operation-recovery/use-operation.ts";
import {
  isUnborn,
  type RefSourceTarget,
  refSource,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import {
  useRepositoryScope,
  useWorktreeState,
} from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

export type ResetActionId = "reset" | `reset.${ResetMode}`;

export interface ResetActions {
  readonly actionFor: (
    target: RefSourceTarget,
  ) => Action<ResetActionId> | undefined;
  readonly pending: PendingReset | undefined;
  readonly running: boolean;
  readonly confirm: () => void;
  readonly cancel: () => void;
}

interface PendingReset {
  readonly branch: string | null;
  readonly label: string;
  readonly target: string;
  readonly mode: ResetMode;
  readonly expectedHead: string;
  readonly failure: ResetDiscardsChanges;
}

const modes: readonly { readonly mode: ResetMode; readonly label: string }[] = [
  { mode: "soft", label: "Keep changes staged" },
  { mode: "mixed", label: "Keep changes unstaged" },
  { mode: "hard", label: "Discard changes…" },
];

export function useResetActions(): ResetActions {
  const scope = useRepositoryScope();
  const { refs } = useScopedRepositoryRefs();
  const head = useActiveHead();
  const operation = useOperation(scope).data;
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const undoMove = useUndoMove();
  const command = useCommand(RepositoryReflogApi.reset);
  const [asked, setPending] = useWorktreeState<PendingReset>();
  const branch = head?.branch ?? null;
  const pending = asked?.branch === branch ? asked : undefined;

  const run = async (
    {
      branch,
      label,
      target,
      mode,
      expectedHead,
    }: Omit<PendingReset, "failure">,
    discard?: string,
  ) => {
    const name = branch ?? "HEAD";
    const result = await command.run({
      branch,
      target,
      mode,
      expectedHead,
      ...(discard === undefined ? {} : { discard }),
    });
    const failure = result._tag === "Rejected" ? result.failure : undefined;
    setPending(
      failure?._tag === "ResetDiscardsChanges"
        ? { branch, label, target, mode, expectedHead, failure }
        : undefined,
    );
    if (failure?._tag === "ResetDiscardsChanges") return;
    errorToast.failure("reset", result, {
      HeadMoved: () => `${name} moved before the reset ran. Nothing changed.`,
      RefMissing: () => "That commit no longer exists.",
    });
    if (result._tag !== "Ok") return;
    const moved = { branch, from: expectedHead, to: result.value.head };
    statusToast.undoable("reset", `Reset ${name} to ${label}`, {
      run: () => undoMove(moved, mode),
      applies: movedHeadStays(moved),
    });
  };

  const actionFor = (
    target: RefSourceTarget,
  ): Action<ResetActionId> | undefined => {
    const source = refs === undefined ? undefined : refSource(refs, target);
    if (
      source === undefined ||
      head === undefined ||
      isUnborn(head.commit) ||
      scope?.writable !== true ||
      source.commit === head.commit
    )
      return undefined;
    const reason =
      operation !== undefined &&
      operation.kind !== "idle" &&
      !(operation.kind === "rebase" && operation.phase === "edit")
        ? `${operationKindLabel(operation.kind)} in progress`
        : command.running
          ? "Resetting…"
          : undefined;
    const reset = {
      branch,
      label: source.label,
      target: source.commit,
      expectedHead: head.commit,
    };
    return {
      id: "reset",
      label: `Reset ${branch ?? "HEAD"} to here`,
      group: "operation",
      enabled: reason === undefined,
      ...(reason === undefined ? {} : { reason }),
      run: () => undefined,
      submenu: {
        actions: modes.map(({ mode, label }) => ({
          id: `reset.${mode}`,
          label,
          enabled: true,
          run: () => void run({ ...reset, mode }),
        })),
      },
    };
  };

  return {
    actionFor,
    pending,
    running: command.running,
    confirm: () => {
      if (pending !== undefined) void run(pending, pending.failure.fingerprint);
    },
    cancel: () => setPending(undefined),
  };
}

export function ResetConfirmation({ reset }: { readonly reset: ResetActions }) {
  const { pending } = reset;
  if (pending === undefined) return null;
  const { count, onlyHere, onUpstream, fingerprint } = pending.failure;
  const name = pending.branch ?? "HEAD";
  return (
    <ConfirmNotice
      action={count === 0 ? "Reset" : "Discard and reset"}
      busy={reset.running ? "Resetting" : undefined}
      key={fingerprint}
      onCancel={reset.cancel}
      onConfirm={reset.confirm}
      title={
        count === 0
          ? `Reset ${name} to ${pending.label}?`
          : `Reset ${name} and discard changes?`
      }
    >
      {onlyHere === 0 ? null : (
        <p>{leaving(onlyHere, name, "on no other branch ")}</p>
      )}
      {onUpstream === 0 ? null : (
        <p>{leaving(onUpstream, name, "", "pushed ")}</p>
      )}
      {count === 0 ? null : (
        <p>
          {pending.mode === "hard" ? "Uncommitted" : "Staged"} edits in{" "}
          {count === 1 ? "1 file" : `${count} files`} will be lost. The reflog
          can't bring them back.
        </p>
      )}
    </ConfirmNotice>
  );
}

function leaving(count: number, branch: string, where: string, kind = "") {
  return `${count} ${kind}${count === 1 ? "commit" : "commits"} ${where}will leave ${branch}.`;
}

import { useEffect, useState } from "react";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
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
import {
  ConfirmNotice,
  LostFiles,
} from "#web/features/notifications/persistent-notification.tsx";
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
  useHistoryProgress,
  type WatchedHistory,
} from "#web/features/repository-history/use-commit-dates.ts";
import {
  commitDraftKey,
  restoreCommitDraft,
} from "#web/features/working-changes/hooks/use-commit-draft.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import {
  useRepositoryScope,
  useWorktreeState,
} from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

export type ResetActionId = "reset" | "undoCommit" | `reset.${ResetMode}`;

export interface ResetActions {
  readonly actionFor: (
    target: RefSourceTarget,
  ) => Action<ResetActionId> | undefined;
  readonly undoCommitFor: (oid: string) => Action<ResetActionId> | undefined;
  readonly headSubject: string | undefined;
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
  { mode: "soft", label: "Soft" },
  { mode: "mixed", label: "Mixed" },
  { mode: "hard", label: "Hard" },
];

export function useResetActions(
  history: WatchedHistory | undefined,
): ResetActions {
  const scope = useRepositoryScope();
  const { refs } = useScopedRepositoryRefs();
  const { environmentId = "", requests } = useEnvironment();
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
      HeadMoved: () => `${name} moved.`,
      RefMissing: () => "That commit no longer exists.",
    });
    if (result._tag !== "Ok") return;
    const moved = { branch, from: expectedHead, to: result.value.head };
    statusToast.undoable("reset", `Reset ${name} to ${label}`, {
      run: () => undoMove(moved, mode),
      applies: movedHeadStays(moved),
      ...(discard === undefined && mode !== "mixed"
        ? {}
        : { label: `Restore ${name}` }),
    });
  };

  const reason =
    operation !== undefined &&
    operation.kind !== "idle" &&
    !(operation.kind === "rebase" && operation.phase === "edit")
      ? `${operationKindLabel(operation.kind)} in progress`
      : command.running
        ? "Resetting…"
        : undefined;

  const undoCommit = async (oid: string) => {
    if (scope === undefined || history === undefined) return;
    const { repositoryId, worktreePath } = scope;
    const [commits, messages] = await Promise.all([
      history.ask({ _tag: "Commits", oids: [oid] }).catch(() => undefined),
      requests(CommitInspectionApi.messages, {
        repositoryId,
        worktreePath,
        oids: [oid],
      }).catch(() => undefined),
    ]);
    const parents = commits?.[0]?.parents;
    const message = messages?.[0]?.message.trim();
    const [parent] = parents ?? [];
    if (parent === undefined || parents?.length !== 1 || message === undefined)
      return errorToast.show(
        "undoCommit",
        parents === undefined || message === undefined
          ? "The commit could not be read."
          : parent === undefined
            ? "This is the first commit."
            : "This is a merge commit.",
      );
    const result = await command.run({
      branch,
      target: parent,
      mode: "soft",
      expectedHead: oid,
    });
    errorToast.failure("undoCommit", result, {
      HeadMoved: () => `${branch ?? "HEAD"} moved.`,
      RefMissing: () => "The parent commit no longer exists.",
    });
    if (result._tag !== "Ok") return;
    const takeBack = restoreCommitDraft(
      commitDraftKey(environmentId, repositoryId, worktreePath),
      branch,
      message,
    );
    const moved = { branch, from: oid, to: result.value.head };
    statusToast.undoable("undoCommit", `Commit ${oid.slice(0, 8)} undone`, {
      label: "Restore commit",
      run: () => undoMove(moved, "soft", takeBack),
      applies: movedHeadStays(moved),
    });
  };

  const headOid =
    head === undefined || isUnborn(head.commit) ? "" : head.commit;
  const progress = useHistoryProgress(history);
  const [read, setRead] = useState<{
    readonly oid: string;
    readonly parents: number;
    readonly subject: string;
  }>();
  useEffect(() => {
    if (history === undefined || progress === undefined || headOid === "")
      return;
    const controller = new AbortController();
    history
      .ask({ _tag: "Commits", oids: [headOid] }, controller.signal)
      .then(([commit]) => {
        if (commit !== undefined)
          setRead({
            oid: headOid,
            parents: commit.parents.length,
            subject: commit.subject,
          });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [history, headOid, progress]);
  const undoReason = (oid: string) => {
    if (reason !== undefined || read?.oid !== oid || read.parents === 1)
      return reason;
    return read.parents === 0 ? "First commit" : "Merge commit";
  };

  const undoCommitFor = (oid: string): Action<ResetActionId> | undefined => {
    const upstream = refs?.branches.find(
      ({ name }) => name === branch,
    )?.upstream;
    const blocked = undoReason(oid);
    return head?.commit !== oid ||
      scope?.writable !== true ||
      (upstream !== undefined && !upstream.gone && !((upstream.ahead ?? 0) > 0))
      ? undefined
      : {
          id: "undoCommit",
          label: "Undo commit",
          group: "operation",
          enabled: blocked === undefined,
          ...(blocked === undefined ? {} : { reason: blocked }),
          run: () => void undoCommit(oid),
        };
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
    undoCommitFor,
    headSubject: read?.oid === headOid ? read.subject : undefined,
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
  const { count, fingerprint, paths } = pending.failure;
  const mode = modes.find(({ mode }) => mode === pending.mode);
  const target = pending.target.slice(0, 8);
  const edits = pending.mode === "hard" ? "Edits" : "Staged edits";
  return (
    <ConfirmNotice
      action="Discard and reset"
      busy={reset.running ? "Resetting" : undefined}
      key={fingerprint}
      onCancel={reset.cancel}
      onConfirm={reset.confirm}
      summary={`${edits} in ${count.toLocaleString()} ${count === 1 ? "file" : "files"}`}
      targetIsCommit
      target={target}
      title={`${mode?.label} reset ${pending.branch ?? "HEAD"} to ${target}?`}
    >
      <LostFiles paths={paths} count={count} />
    </ConfirmNotice>
  );
}

import { IconGitBranch } from "@tabler/icons-react";
import {
  type OperationStarted,
  RepositoryOperationsApi,
  type StartOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type {
  ErrorAction,
  LastingUndo,
  StatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  quotedSubject,
  rewrite,
} from "#web/features/operation-recovery/operation-messages.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

type Operation = StartOperation["operation"];

function describe(
  operation: Operation,
  subject?: string,
): {
  action: ErrorAction;
  verb: string;
  target: string;
  completed?: (branch: string) => string;
} {
  switch (operation._tag) {
    case "Merge":
      return {
        action: "merge",
        verb: operation.mode === "squash" ? "Squashing" : "Merging",
        target:
          operation.source.ref ??
          subject ??
          operation.source.commit.slice(0, 8),
      };
    case "Rebase":
      if (operation.plan && operation.onto.ref === null)
        return { action: "rebase", ...rewrite(operation.plan, subject) };
      return {
        action: "rebase",
        verb: "Rebasing onto",
        target: operation.onto.ref ?? operation.onto.commit.slice(0, 8),
      };
    case "CherryPick":
    case "Revert": {
      const first = operation.commits[0]?.slice(0, 8);
      const count = operation.commits.length;
      const target =
        count === 1 && first
          ? (subject ?? first)
          : `${count} commits starting with ${first}`;
      return operation._tag === "CherryPick"
        ? { action: "cherryPick", verb: "Cherry-picking", target }
        : { action: "revert", verb: "Reverting", target };
    }
  }
}

export function OperationBadge() {
  const { latest } = useCommand(RepositoryOperationsApi.start);
  if (!latest?.pending || !latest.input) return null;
  const { verb, target } = describe(latest.input.operation);
  const label = `${verb} ${target}…`;
  return (
    <output
      aria-label={label}
      className="flex min-w-0 max-w-full items-center gap-1 rounded-control border border-warning/25 bg-warning-surface px-1.5 py-0.5 text-meta font-medium text-warning"
    >
      <IconGitBranch aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="line-clamp-2 wrap-anywhere">{label}</span>
    </output>
  );
}

export function reportCompletion(
  toast: StatusToast,
  operation: Operation,
  branch: string,
  { outcome, stashKept }: OperationStarted,
  subject?: string,
  undo?: LastingUndo,
) {
  if (outcome === "Stopped" || stashKept) return;
  const { action, target, completed } = describe(
    operation,
    subject === undefined ? undefined : quotedSubject(subject),
  );
  const rewritten = (title: string) =>
    undo === undefined
      ? toast.success(action, title)
      : toast.undoable(action, title, undo);
  if (completed)
    return rewritten(
      outcome === "UpToDate" ? `No changes to ${branch}` : completed(branch),
    );
  switch (outcome) {
    case "UpToDate":
      return toast.success(
        action,
        `${branch} is already up to date with ${target}`,
      );
    case "FastForwarded":
      return toast.success(
        action,
        `Fast-forwarded ${branch} to ${target}`,
        undo?.run,
      );
    case "Staged":
      return toast.success(
        action,
        action === "revert"
          ? `Staged revert of ${target} on ${branch}`
          : `Staged changes from ${target} on ${branch}`,
      );
    case "Rebased":
      return rewritten(`Rebased ${branch} onto ${target}`);
    case "Committed":
      if (action === "cherryPick")
        return toast.success(
          action,
          `Cherry-picked ${target} onto ${branch}`,
          undo?.run,
        );
      if (action === "revert")
        return toast.success(
          action,
          `Reverted ${target} on ${branch}`,
          undo?.run,
        );
      return toast.success(
        action,
        `Merged ${target} into ${branch}`,
        undo?.run,
      );
  }
}

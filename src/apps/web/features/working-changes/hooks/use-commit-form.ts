import type { KeyboardEvent } from "react";
import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import { useLargeFiles } from "#web/features/large-files/large-files.tsx";
import { useWorktreeOperation } from "#web/features/operation-recovery/use-operation.ts";
import { isShortcut } from "#web/features/shortcuts/shortcuts.tsx";
import { useDraftText } from "#web/features/working-changes/hooks/use-commit-draft.ts";
import {
  commitSubjectId,
  type WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";

const noFiles: RepositoryChanges["unstaged"] = [];

export type CommitEditorView = Pick<
  WorkingChangesView,
  | "changes"
  | "draft"
  | "leftDraft"
  | "stageFirst"
  | "act"
  | "amend"
  | "toggleAmend"
  | "busy"
  | "committing"
  | "loading"
  | "commit"
  | "conflicts"
  | "scope"
>;

export function useCommitForm(view: CommitEditorView, writable: boolean) {
  const { busy, loading, amend, changes } = view;
  const [draft, editDraft] = useDraftText(view.draft);
  const recovery = useWorktreeOperation(usePanelFeature()?.scope);
  const operation = recovery?.operation;
  const editStop = operation?.kind === "rebase" && operation.phase === "edit";
  const blocked =
    recovery !== null &&
    (recovery.checking ||
      recovery.busy ||
      (operation?.kind !== "idle" && !editStop));
  const continues =
    operation != null &&
    (operation.phase === "conflicts" || operation.phase === "ready") &&
    operation.actions.some(({ action }) => action === "continue");
  const disabled = !writable || busy || loading;
  const largeFiles = useLargeFiles(changes?.unstaged ?? noFiles);
  const staged = changes?.staged.length ?? 0;
  const all = staged === 0;
  const conflicted = view.conflicts.rows.length > 0;
  const count = all
    ? conflicted
      ? 0
      : (changes?.unstaged.length ?? 0)
    : staged;
  const needsLfs =
    all && largeFiles.missing && changes?.unstaged.some(({ lfs }) => lfs);
  const stageFirst = view.stageFirst && !amend && !conflicted;
  const ready = !disabled && !blocked && !conflicted;
  const canCommit =
    ready &&
    !stageFirst &&
    Boolean(draft.subject.trim()) &&
    (amend || (count > 0 && !needsLfs));
  const canSubmit = stageFirst ? ready && !needsLfs : canCommit;
  const submit = () => {
    if (!canSubmit) return;
    if (stageFirst)
      void view.act("stage", "unstaged", { _tag: "All" }, [commitSubjectId]);
    else void view.commit();
  };
  const files = `${count.toLocaleString()} ${all ? "" : "staged "}${count === 1 ? "file" : "files"}`;
  const scope = `${all && count > 1 ? "all " : ""}${files}`;
  const label = count === 0 ? "Commit" : `Commit ${scope}`;
  return {
    draft,
    editDraft,
    canCommit,
    canSubmit,
    submit,
    pushLabel: amend || stageFirst ? undefined : `${label} and push`,
    preparedMessage:
      !continues || amend
        ? null
        : operation.stagesOnly
          ? "Continue stages the remaining changes without committing."
          : "Continue uses the message Git prepared.",
    canAmend: amend
      ? writable && !busy
      : !disabled && changes?.head != null && !blocked,
    fieldsReadOnly: loading || view.committing !== undefined,
    label: view.committing
      ? "Committing…"
      : amend
        ? "Amend commit"
        : stageFirst
          ? `Stage ${scope}`
          : label,
    onFieldKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.nativeEvent.isComposing || !isShortcut("submit", event)) return;
      event.preventDefault();
      if (!event.repeat) submit();
    },
  };
}

export type CommitForm = ReturnType<typeof useCommitForm>;

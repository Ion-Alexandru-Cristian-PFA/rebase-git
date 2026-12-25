import type { KeyboardEvent } from "react";
import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import { useLargeFiles } from "#web/features/large-files/large-files.tsx";
import { useWorktreeOperation } from "#web/features/operation-recovery/use-operation.ts";
import { isPaused } from "#web/features/operation-recovery/use-operation-recovery.ts";
import { isShortcut } from "#web/features/shortcuts/shortcuts.tsx";
import {
  draftVersion,
  useDraftText,
} from "#web/features/working-changes/hooks/use-commit-draft.ts";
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
  | "rootId"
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
  const stageFirst = amend || conflicted ? undefined : view.stageFirst;
  const needsLfs =
    all &&
    largeFiles.missing &&
    (stageFirst ?? changes?.unstaged)?.some(({ lfs }) => lfs);
  const ready = !disabled && !blocked && !conflicted;
  const committable =
    ready && stageFirst === undefined && (amend || (count > 0 && !needsLfs));
  const needsSubject = committable && draft.subject.trim() === "";
  const canCommit = committable && !needsSubject;
  const canSubmit =
    stageFirst === undefined
      ? canCommit
      : ready && !needsLfs && stageFirst.length > 0;
  const filtered = stageFirst !== undefined && stageFirst.length < count;
  const submit = () => {
    if (needsSubject) document.getElementById(commitSubjectId)?.focus();
    if (!canSubmit) return;
    if (stageFirst === undefined) void view.commit();
    else
      void view.act(
        "stage",
        "unstaged",
        filtered
          ? { _tag: "Files", paths: stageFirst.map(({ path }) => path) }
          : { _tag: "All" },
        [commitSubjectId],
      );
  };
  const scope = all && count > 1 ? " all" : "";
  return {
    draft,
    editDraft,
    operation: operation != null && isPaused(operation) ? operation : undefined,
    idle: operation?.kind === "idle",
    version: JSON.stringify([changes?.revision, draftVersion(draft)]),
    canCommit,
    canSubmit,
    needsSubject,
    submit,
    canPush: !amend && stageFirst === undefined,
    preparedMessage:
      !continues || amend
        ? null
        : operation.stagesOnly
          ? "Continues without a commit"
          : "Uses Git's message",
    canAmend: amend
      ? writable && !busy
      : !disabled && changes?.head != null && !blocked,
    fieldsReadOnly: loading || view.committing !== undefined,
    label: view.committing
      ? "Committing…"
      : amend
        ? "Amend commit"
        : stageFirst === undefined
          ? `Commit${scope}`
          : stageFirst.length === 0
            ? "Stage"
            : `Stage${filtered ? "" : scope}`,
    onFieldKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.nativeEvent.isComposing || !isShortcut("submit", event)) return;
      event.preventDefault();
      if (!event.repeat) submit();
    },
  };
}

export type CommitForm = ReturnType<typeof useCommitForm>;

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { RepositoryOperation } from "#contracts/repository-operations/repository-operations.contract.ts";
import { OperationControls } from "#web/features/operation-recovery/operation-controls.tsx";
import { operationTitle } from "#web/features/operation-recovery/operation-messages.ts";
import { useOperationAction } from "#web/features/operation-recovery/use-operation.ts";
import {
  hookOutput,
  useOperationRecovery,
} from "#web/features/operation-recovery/use-operation-recovery.ts";
import { isShortcut, useShortcut } from "#web/features/shortcuts/shortcuts.tsx";
import {
  besideFields,
  CommitDescription,
  CommitSubject,
  commitFields,
  rowDescription,
  rowSubject,
} from "#web/features/working-changes/components/commit-editor.tsx";
import { CommitFailure } from "#web/features/working-changes/components/commit-output.tsx";
import {
  type CommitDraft,
  commitMessage,
  decodeDraft,
  draftFromMessage,
  draftVersion,
} from "#web/features/working-changes/hooks/use-commit-draft.ts";
import type { CommitEditorView } from "#web/features/working-changes/hooks/use-commit-form.ts";
import { commitSubjectId } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { focusWasLost } from "#web/lib/focus.ts";
import type { Store } from "#web/platform/store/store.ts";
import { useStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

interface PausedOperationProps {
  readonly view: Pick<CommitEditorView, "scope" | "rootId">;
  readonly operation: RepositoryOperation;
}

interface EditedMessage {
  readonly of: string;
  readonly draft: CommitDraft;
}

export function OperationForm({
  view,
  operation,
  edited,
}: PausedOperationProps & { readonly edited: Store<EditedMessage | null> }) {
  const { scope } = view;
  const recovery = useOperationRecovery(scope, { showsHooks: true });
  const { state } = recovery;
  const { latest } = useOperationAction(scope);
  const [dismissedAt, setDismissedAt] = useState<number>();
  const hookFailure =
    latest?.result === undefined || latest.submittedAt === dismissedAt
      ? undefined
      : hookOutput(latest.result);
  const primary = useRef<HTMLButtonElement>(null);
  const { draft, editDraft, message } = useMessageDraft(edited, operation);
  const incomplete = draft?.subject.trim() === "";
  const submit = () => {
    if (incomplete) document.getElementById(commitSubjectId)?.focus();
    else primary.current?.click();
  };
  useShortcut("submit", primary, submit);
  useFocusChangesAfter(view.rootId);
  const { busy } = state;
  const fields = draft && {
    draft,
    editDraft,
    fieldsReadOnly: busy,
    onFieldKeyDown: submitWith(submit),
  };
  return (
    <>
      {hookFailure === undefined ? null : (
        <CommitFailure
          output={hookFailure}
          dismiss={() => setDismissedAt(latest?.submittedAt)}
        />
      )}
      <section
        aria-label="Commit editor"
        className="@container/commit shrink-0 border-border border-t bg-background p-2"
      >
        <div className={commitFields}>
          {fields === null ? null : (
            <CommitSubject
              className={rowSubject}
              form={fields}
              placeholder="Commit message"
            />
          )}
          {fields === null ? null : (
            <CommitDescription form={fields} className={rowDescription} />
          )}
          <div className={fields === null ? undefined : besideFields}>
            <OperationControls
              {...recovery}
              state={{
                ...state,
                operation,
                checking: state.checking || state.operation === null,
              }}
              layout="form"
              primaryRef={primary}
              version={draft && draftVersion(draft)}
              incomplete={incomplete}
              execute={(action, revision) => {
                if (action === "continue" && incomplete)
                  document.getElementById(commitSubjectId)?.focus();
                else
                  recovery.execute(
                    action,
                    revision,
                    action === "continue" ? (message ?? undefined) : undefined,
                  );
              }}
            >
              <p
                className="min-w-48 flex-1 pl-3 text-meta text-muted-foreground"
                aria-live="polite"
              >
                {busy ? "Working…" : operationNote(operation, draft?.subject)}
              </p>
            </OperationControls>
          </div>
        </div>
      </section>
    </>
  );
}

export function EditStopControls({ view, operation }: PausedOperationProps) {
  const recovery = useOperationRecovery(view.scope);
  useFocusChangesAfter(view.rootId);
  return (
    <OperationControls {...recovery} layout="form">
      <p className="text-meta text-muted-foreground" aria-live="polite">
        {operationNote(operation)}
      </p>
    </OperationControls>
  );
}

function operationNote(operation: RepositoryOperation, subject?: string) {
  const { kind, message, onto, progress, unresolvedPaths } = operation;
  const source = operation.mergedBranch;
  const shown = subject ?? (message && draftFromMessage(message).subject);
  const named =
    kind === "merge" &&
    shown !== null &&
    (source === null
      ? shown.startsWith("Merge ")
      : shown.split(/[\s'"]+/).includes(source));
  const reason = operation.actions.find(
    ({ action }) => action === "continue",
  )?.reason;
  const place = [
    named
      ? undefined
      : kind === "rebase" && onto !== null
        ? `Onto ${onto.name}`
        : operationTitle(operation),
    progress === null || progress.total === 1
      ? undefined
      : `commit ${progress.current} of ${progress.total}`,
    unresolvedPaths.length > 0 ? undefined : reason,
  ]
    .filter(Boolean)
    .join(" · ");
  if (unresolvedPaths.length === 0) return place;
  return (
    <>
      {place === "" ? null : `${place} · `}
      <span className="font-medium text-foreground">Resolve conflicts</span>
    </>
  );
}

function submitWith(submit: () => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || !isShortcut("submit", event)) return;
    event.preventDefault();
    if (!event.repeat) submit();
  };
}

function useFocusChangesAfter(rootId: string) {
  useEffect(
    () => () => {
      if (focusWasLost()) document.getElementById(rootId)?.focus();
    },
    [rootId],
  );
}

export function useEditedMessage(
  { repositoryId, worktreePath }: CommitEditorView["scope"],
  idle: boolean,
) {
  const store = useStoredStore(
    `rebase:operation-message:v1:${JSON.stringify([repositoryId, worktreePath])}`,
    decodeEdited,
    { followOtherWindows: true },
  );
  useEffect(() => {
    if (idle) store.set(null);
  }, [idle, store]);
  return store;
}

function useMessageDraft(
  store: Store<EditedMessage | null>,
  { kind, origin, commit, message }: RepositoryOperation,
) {
  const edited = useStore(store);
  const of = `${kind}:${origin}:${commit}`;
  const editDraft = (draft: CommitDraft) => store.set({ of, draft });
  if (message === null) return { draft: null, editDraft, message };
  if (edited?.of !== of)
    return { draft: draftFromMessage(message), editDraft, message };
  return {
    draft: edited.draft,
    editDraft,
    message: commitMessage(edited.draft),
  };
}

function decodeEdited(saved: unknown): EditedMessage | null {
  const { of, draft } = Object(saved);
  const decoded = decodeDraft(draft);
  return typeof of === "string" && decoded !== null
    ? { of, draft: decoded }
    : null;
}

import { IconCheck } from "@tabler/icons-react";
import { type KeyboardEvent, useId } from "react";
import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { useLargeFiles } from "#web/features/large-files/large-files.tsx";
import { operationKindLabel } from "#web/features/operation-recovery/operation-messages.ts";
import { useWorktreeOperation } from "#web/features/operation-recovery/use-operation.ts";
import { useDraftText } from "#web/features/working-changes/hooks/use-commit-draft.ts";
import {
  commitSubjectId,
  type WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";

const noFiles: RepositoryChanges["unstaged"] = [];
const subjectSoftLimit = 50;
const subjectHardLimit = 72;

export type CommitEditorView = Pick<
  WorkingChangesView,
  | "changes"
  | "draft"
  | "amend"
  | "toggleAmend"
  | "busy"
  | "committing"
  | "loading"
  | "commit"
  | "conflicts"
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
  const canCommit =
    !disabled &&
    !blocked &&
    !conflicted &&
    Boolean(draft.subject.trim()) &&
    (amend || (count > 0 && !needsLfs));
  return {
    draft,
    editDraft,
    count,
    canCommit,
    preparedMessage:
      !continues || amend
        ? null
        : operation.stagesOnly
          ? "Continue stages the remaining changes without committing."
          : `Continue ${operationKindLabel(operation.kind).toLowerCase()} uses the message Git prepared.`,
    canAmend: amend
      ? writable && !busy
      : !disabled && changes?.head != null && !blocked,
    fieldsReadOnly: loading || view.committing,
    label: view.committing
      ? "Working…"
      : amend
        ? "Amend commit"
        : `Commit ${all && count > 1 ? "all " : ""}${count} ${count === 1 ? "file" : "files"}`,
    onFieldKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (
        event.nativeEvent.isComposing ||
        event.key !== "Enter" ||
        !(event.ctrlKey || event.metaKey)
      )
        return;
      event.preventDefault();
      if (canCommit) void view.commit();
    },
  };
}

type CommitForm = ReturnType<typeof useCommitForm>;

export function CommitEditor({
  view,
  writable,
}: {
  readonly view: CommitEditorView;
  readonly writable: boolean;
}) {
  const form = useCommitForm(view, writable);
  const { draft, editDraft } = form;
  if (form.preparedMessage !== null)
    return <PreparedMessage>{form.preparedMessage}</PreparedMessage>;
  return (
    <section
      className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto border-border border-t bg-background p-3"
      aria-label="Commit editor"
    >
      <CommitSubject form={form} placeholder="Commit message" />
      <textarea
        aria-label="Commit description"
        placeholder="Description"
        className="min-h-12 w-full flex-1 resize-none rounded-control border border-input bg-field px-[calc(--spacing(3)-1px)] py-1.5 text-control text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        value={draft.description}
        readOnly={form.fieldsReadOnly}
        maxLength={28000}
        onKeyDown={form.onFieldKeyDown}
        onChange={(event) =>
          editDraft({ ...draft, description: event.target.value })
        }
      />
      <AmendCheckbox form={form} view={view} label="Amend last commit" />
      <Button
        className="w-full shrink-0 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
        aria-keyshortcuts="Control+Enter Meta+Enter"
        disabled={!form.canCommit}
        onClick={view.commit}
      >
        {form.label}
      </Button>
    </section>
  );
}

export function PreparedMessage({ children }: { readonly children: string }) {
  return (
    <section
      aria-label="Commit editor"
      className="shrink-0 border-border border-t bg-background p-3 text-control text-muted-foreground"
    >
      {children}
    </section>
  );
}

export function CommitSubject({
  form,
  placeholder,
  onFocus,
}: {
  readonly form: CommitForm;
  readonly placeholder: string;
  readonly onFocus?: () => void;
}) {
  const { draft, editDraft, onFieldKeyDown } = form;
  const subjectLength = draft.subject.length;
  const showSubjectCount = subjectLength > subjectSoftLimit;
  const subjectCountId = useId();
  return (
    <div className="relative">
      <Input
        id={commitSubjectId}
        aria-label="Commit subject"
        aria-describedby={showSubjectCount ? subjectCountId : undefined}
        placeholder={placeholder}
        className={showSubjectCount ? "pr-13" : undefined}
        value={draft.subject}
        readOnly={form.fieldsReadOnly}
        maxLength={2000}
        onFocus={onFocus}
        onKeyDown={onFieldKeyDown}
        onChange={(event) =>
          editDraft({ ...draft, subject: event.target.value })
        }
      />
      <span
        id={subjectCountId}
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {showSubjectCount
          ? `Subject length ${subjectLength} of ${subjectHardLimit} characters`
          : ""}
      </span>
      {showSubjectCount ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-meta tabular-nums ${
            subjectLength > subjectHardLimit
              ? "text-warning"
              : "text-muted-foreground"
          }`}
        >
          {subjectLength}/{subjectHardLimit}
        </span>
      ) : null}
    </div>
  );
}

export function AmendCheckbox({
  form,
  view,
  label,
}: {
  readonly form: CommitForm;
  readonly view: Pick<CommitEditorView, "amend" | "toggleAmend">;
  readonly label: string;
}) {
  return (
    <label className="flex shrink-0 items-center gap-2 py-1 text-control text-muted-foreground has-disabled:opacity-50">
      <span className="relative grid size-4 shrink-0 place-items-center">
        <input
          type="checkbox"
          className="peer size-4 appearance-none rounded-control border border-input bg-field outline-none checked:border-primary checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring/30"
          checked={view.amend}
          disabled={!form.canAmend}
          onChange={(event) => view.toggleAmend(event.target.checked)}
        />
        <IconCheck
          aria-hidden="true"
          className="pointer-events-none absolute size-3 text-primary-foreground opacity-0 peer-checked:opacity-100"
          stroke={3}
        />
      </span>
      {label}
    </label>
  );
}

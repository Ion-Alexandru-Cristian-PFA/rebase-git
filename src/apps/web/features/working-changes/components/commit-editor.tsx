import { IconCheck, IconCopy, IconX } from "@tabler/icons-react";
import { type KeyboardEvent, useId } from "react";
import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import { Button, buttonVariants } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import { useLargeFiles } from "#web/features/large-files/large-files.tsx";
import { operationKindLabel } from "#web/features/operation-recovery/operation-messages.ts";
import { useWorktreeOperation } from "#web/features/operation-recovery/use-operation.ts";
import {
  activeHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { resolvePushTarget } from "#web/features/remote-sync/push-target.ts";
import {
  draftFromMessage,
  useDraftText,
} from "#web/features/working-changes/hooks/use-commit-draft.ts";
import {
  commitSubjectId,
  type WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";

const noFiles: RepositoryChanges["unstaged"] = [];
const subjectSoftLimit = 50;
const subjectHardLimit = 72;
const maximumSubject = 2_000;
export const maximumDescription = 28_000;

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
    fieldsReadOnly: loading || view.committing !== undefined,
    label: view.committing
      ? "Committing…"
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
        maxLength={maximumDescription}
        onKeyDown={form.onFieldKeyDown}
        onChange={(event) =>
          editDraft({ ...draft, description: event.target.value })
        }
      />
      {view.committing === undefined ? (
        <AmendCheckbox form={form} view={view} label="Amend last commit" />
      ) : (
        <CommitProgress {...view.committing} />
      )}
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
        maxLength={maximumSubject}
        onFocus={onFocus}
        onKeyDown={onFieldKeyDown}
        onChange={(event) =>
          editDraft({ ...draft, subject: event.target.value })
        }
        onPaste={(event) => {
          const text = event.clipboardData.getData("text/plain").trim();
          if (form.fieldsReadOnly || !text.includes("\n")) return;
          event.preventDefault();
          const { selectionStart, selectionEnd } = event.currentTarget;
          const pasted = draftFromMessage(text);
          editDraft({
            subject: (
              draft.subject.slice(0, selectionStart ?? 0) +
              pasted.subject +
              draft.subject.slice(selectionEnd ?? 0)
            ).slice(0, maximumSubject),
            description: [pasted.description, draft.description]
              .filter(Boolean)
              .join("\n\n")
              .slice(0, maximumDescription),
          });
        }}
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
  readonly view: Pick<
    CommitEditorView,
    "amend" | "toggleAmend" | "changes" | "scope"
  >;
  readonly label: string;
}) {
  const pushed = useHeadPushed(view) && view.amend;
  const pushedId = useId();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2">
      <label className="flex shrink-0 items-center gap-2 py-1 text-control text-muted-foreground has-disabled:opacity-50">
        <span className="relative grid size-4 shrink-0 place-items-center">
          <input
            type="checkbox"
            className="peer size-4 appearance-none rounded-control border border-input bg-field outline-none checked:border-primary checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring/30"
            checked={view.amend}
            aria-describedby={pushed ? pushedId : undefined}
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
      {pushed ? (
        <span id={pushedId} className="text-meta text-warning">
          Already pushed, needs a force push
        </span>
      ) : null}
    </div>
  );
}

function useHeadPushed({
  scope,
  changes,
}: Pick<CommitEditorView, "scope" | "changes">) {
  const { refs } = useScopedRepositoryRefs();
  const head = refs && activeHead(refs, scope.worktreePath);
  const upstream = resolvePushTarget(refs, head?.branch)?.upstream;
  return (
    head !== undefined &&
    head.commit === changes?.head &&
    upstream !== undefined &&
    !upstream.gone &&
    upstream.ahead === 0
  );
}

export function CommitProgress({
  output,
  cancel,
}: NonNullable<CommitEditorView["committing"]>) {
  return (
    <div className="flex h-7 min-w-0 flex-[1_1_8rem] items-center gap-2">
      <p
        role="status"
        className="min-w-0 flex-1 truncate font-mono text-meta text-muted-foreground"
      >
        {output}
      </p>
      <Button size="xs" variant="ghost" onClick={cancel}>
        Cancel
      </Button>
    </div>
  );
}

export function CommitFailure({
  output,
  dismiss,
}: NonNullable<WorkingChangesView["failedCommit"]>) {
  return (
    <section
      aria-label="Commit output"
      className="shrink-0 border-destructive/30 border-t bg-destructive/10 px-3 py-2"
    >
      <div className="flex items-center gap-1">
        <h2 role="alert" className="flex-1 text-control font-medium">
          Couldn't commit
        </h2>
        <CopyPill
          value={output}
          label="output"
          className={buttonVariants({ variant: "ghost", size: "xs" })}
        >
          <IconCopy /> Copy
        </CopyPill>
        <Button
          aria-label="Dismiss commit output"
          size="icon-xs"
          variant="ghost"
          onClick={() => {
            dismiss();
            document.getElementById(commitSubjectId)?.focus();
          }}
        >
          <IconX />
        </Button>
      </div>
      <pre className="mt-1 max-h-[min(14rem,30cqh)] overflow-auto font-mono text-meta outline-none focus-visible:ring-2 focus-visible:ring-ring/30">
        {output}
      </pre>
    </section>
  );
}

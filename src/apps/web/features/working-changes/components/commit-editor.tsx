import { IconCheck } from "@tabler/icons-react";
import { type ReactNode, useId } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import {
  activeHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { resolvePushTarget } from "#web/features/remote-sync/push-target.ts";
import {
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { CommitProgress } from "#web/features/working-changes/components/commit-output.tsx";
import { draftFromMessage } from "#web/features/working-changes/hooks/use-commit-draft.ts";
import {
  type CommitEditorView,
  type CommitForm,
  useCommitForm,
} from "#web/features/working-changes/hooks/use-commit-form.ts";
import { commitSubjectId } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { cn } from "#web/lib/utils.ts";

const usualSubject = 72;
const maximumSubject = 2_000;
export const maximumDescription = 28_000;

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
      <LeftDraft left={view.leftDraft} />
      <SubmitButton className="w-full shrink-0" form={form}>
        <ShortcutKeys name="submit" />
      </SubmitButton>
    </section>
  );
}

export function SubmitButton({
  form,
  className,
  children,
}: {
  readonly form: CommitForm;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Button
      aria-keyshortcuts={shortcutAria("submit")}
      className={cn(
        "disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
        className,
      )}
      disabled={!form.canSubmit}
      onKeyDown={(event) => {
        if (event.repeat && event.key === "Enter") event.preventDefault();
      }}
      onClick={(event) => {
        if (event.detail <= 1) form.submit();
      }}
    >
      {form.label}
      {children}
    </Button>
  );
}

export function LeftDraft({
  left,
}: {
  readonly left: CommitEditorView["leftDraft"];
}) {
  if (left === undefined) return null;
  return (
    <Button
      className="min-w-0 max-w-full shrink justify-start text-muted-foreground"
      onClick={left.use}
      size="xs"
      variant="ghost"
    >
      <span className="truncate">Use draft from {left.on}</span>
    </Button>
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
  const showSubjectCount = subjectLength > usualSubject;
  const subjectCountId = useId();
  return (
    <div className="relative">
      <Input
        id={commitSubjectId}
        aria-label="Commit subject"
        aria-describedby={showSubjectCount ? subjectCountId : undefined}
        placeholder={placeholder}
        className={showSubjectCount ? "pr-11" : undefined}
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
          ? `Subject is ${subjectLength} characters, over the usual ${usualSubject}`
          : ""}
      </span>
      {showSubjectCount ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-meta text-muted-foreground tabular-nums"
        >
          {subjectLength}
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
            className="peer size-4 appearance-none rounded-[3px] border border-muted-foreground bg-field outline-none checked:border-primary checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring/30"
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

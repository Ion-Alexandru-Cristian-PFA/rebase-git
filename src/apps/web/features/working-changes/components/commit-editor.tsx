import { IconCheck } from "@tabler/icons-react";
import { type KeyboardEvent, type Ref, type RefObject, useId } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { shortcutAria } from "#web/features/shortcuts/shortcuts.tsx";
import { CommitProgress } from "#web/features/working-changes/components/commit-output.tsx";
import { draftFromMessage } from "#web/features/working-changes/hooks/use-commit-draft.ts";
import {
  type CommitEditorView,
  type CommitForm,
  useCommitForm,
} from "#web/features/working-changes/hooks/use-commit-form.ts";
import { commitSubjectId } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { cn } from "#web/lib/utils.ts";

const commitDescriptionId = "commit-description";
const usualSubject = 72;
const nearSubject = 60;
const maximumSubject = 2_000;
const maximumDescription = 28_000;
export const rowSubject = "relative rounded-b-none focus-visible:z-1";
export const joinedDescription =
  "relative -mt-[9px] rounded-t-none focus-visible:z-1";
export const rowDescription = `${joinedDescription} field-sizing-content max-h-[min(12rem,20cqh)] min-h-8.5 py-1.5 sm:min-h-8 sm:py-[5px]`;
export const commitFields =
  "flex flex-col gap-2 @min-[64rem]/commit:grid @min-[64rem]/commit:grid-cols-[minmax(0,1fr)_auto]";
export const commitActions = "flex flex-wrap items-center gap-2";
export const besideFields =
  "@min-[64rem]/commit:col-start-2 @min-[64rem]/commit:row-span-2 @min-[64rem]/commit:row-start-1 @min-[64rem]/commit:mt-[15px] @min-[64rem]/commit:self-start";

export type MessageForm = Pick<
  CommitForm,
  "draft" | "editDraft" | "fieldsReadOnly"
> &
  Partial<Pick<CommitForm, "onFieldKeyDown">>;

export function CommitEditor({
  view,
  writable,
}: {
  readonly view: CommitEditorView;
  readonly writable: boolean;
}) {
  const form = useCommitForm(view, writable);
  if (form.preparedMessage !== null)
    return <PreparedMessage>{form.preparedMessage}</PreparedMessage>;
  return (
    <section
      className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto border-border border-t bg-background p-3"
      aria-label="Commit editor"
    >
      <CommitSubject form={form} placeholder="Commit message" />
      <CommitDescription form={form} className="min-h-12 flex-1" />
      {view.committing === undefined ? (
        <AmendCheckbox form={form} view={view} label="Amend last commit" />
      ) : (
        <CommitProgress {...view.committing} />
      )}
      <LeftDraft left={view.leftDraft} />
      <SubmitButton className="w-full shrink-0" form={form} />
    </section>
  );
}

export function SubmitButton({
  form,
  className,
  ref,
}: {
  readonly form: CommitForm;
  readonly className?: string;
  readonly ref?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <Button
      aria-keyshortcuts={shortcutAria("submit")}
      data-command-target={form.version}
      className={className}
      disabled={!form.canSubmit && !form.needsSubject}
      ref={ref}
      onClick={(event) => {
        if (event.detail <= 1) form.submit();
      }}
      variant={form.needsSubject ? "outline" : "default"}
    >
      {form.label}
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
      <span className="truncate">Move draft from {left.on}</span>
    </Button>
  );
}

export function PreparedMessage({ children }: { readonly children: string }) {
  return (
    <section
      aria-label="Commit editor"
      className="shrink-0 border-border border-t bg-background p-3 text-body text-muted-foreground"
    >
      {children}
    </section>
  );
}

export function CommitSubject({
  form,
  placeholder,
  className,
  id = commitSubjectId,
  descriptionId = commitDescriptionId,
  label = "Commit subject",
  ref,
}: {
  readonly form: MessageForm;
  readonly placeholder: string;
  readonly className?: string;
  readonly id?: string;
  readonly descriptionId?: string;
  readonly label?: string;
  readonly ref?: Ref<HTMLInputElement> | undefined;
}) {
  const { draft, editDraft, onFieldKeyDown } = form;
  const subjectLength = draft.subject.length;
  const showSubjectCount = subjectLength > usualSubject;
  const nearLimit = subjectLength >= nearSubject;
  const subjectCountId = useId();
  const errorToast = useErrorToast();
  return (
    <div className="group/subject relative">
      <Input
        ref={ref}
        id={id}
        aria-label={label}
        aria-describedby={showSubjectCount ? subjectCountId : undefined}
        placeholder={placeholder}
        className={cn(
          "font-medium placeholder:font-normal",
          nearLimit && "pr-11",
          className,
        )}
        value={draft.subject}
        readOnly={form.fieldsReadOnly}
        maxLength={maximumSubject}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !hasModifier(event)) {
            event.preventDefault();
            document.getElementById(descriptionId)?.focus();
          } else onFieldKeyDown?.(event);
        }}
        onChange={(event) =>
          editDraft({ ...draft, subject: event.target.value })
        }
        onPaste={(event) => {
          const text = event.clipboardData.getData("text/plain").trim();
          if (form.fieldsReadOnly) return;
          const { selectionStart, selectionEnd } = event.currentTarget;
          const pasted = draftFromMessage(text);
          const next = {
            subject:
              draft.subject.slice(0, selectionStart ?? 0) +
              pasted.subject +
              draft.subject.slice(selectionEnd ?? 0),
            description: [pasted.description, draft.description]
              .filter(Boolean)
              .join("\n\n"),
          };
          const problem =
            next.subject.length > maximumSubject
              ? tooLong("Subject", maximumSubject)
              : next.description.length > maximumDescription
                ? tooLong("Description", maximumDescription)
                : undefined;
          if (problem === undefined && !text.includes("\n")) return;
          event.preventDefault();
          if (problem === undefined) editDraft(next);
          else errorToast.show("pasteMessage", problem);
        }}
      />
      <span
        id={subjectCountId}
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {showSubjectCount
          ? `Subject is over the usual ${usualSubject} characters`
          : ""}
      </span>
      {nearLimit ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-meta text-muted-foreground tabular-nums",
            !showSubjectCount && "not-group-focus-within/subject:hidden",
          )}
        >
          {subjectLength}
        </span>
      ) : null}
    </div>
  );
}

function hasModifier(event: KeyboardEvent) {
  return event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
}

export function CommitDescription({
  form,
  className,
  id = commitDescriptionId,
  label = "Commit description",
}: {
  readonly form: MessageForm;
  readonly className: string;
  readonly id?: string;
  readonly label?: string;
}) {
  const { draft, editDraft } = form;
  const errorToast = useErrorToast();
  return (
    <textarea
      id={id}
      aria-label={label}
      placeholder="Description"
      className={cn(
        "w-full resize-none rounded-control border border-field-border bg-field px-[calc(--spacing(3)-1px)] py-1.5 text-body text-foreground outline-none placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
        className,
      )}
      value={draft.description}
      readOnly={form.fieldsReadOnly}
      maxLength={maximumDescription}
      onKeyDown={form.onFieldKeyDown}
      onChange={(event) =>
        editDraft({ ...draft, description: event.target.value })
      }
      onPaste={(event) => {
        const { selectionStart, selectionEnd, value } = event.currentTarget;
        const text = event.clipboardData.getData("text/plain");
        const length =
          value.length - (selectionEnd - selectionStart) + text.length;
        if (form.fieldsReadOnly || length <= maximumDescription) return;
        event.preventDefault();
        errorToast.show(
          "pasteMessage",
          tooLong("Description", maximumDescription),
        );
      }}
    />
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
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2">
      <label className="flex shrink-0 items-center gap-2 py-1 text-body text-muted-foreground has-disabled:opacity-50">
        <span className="relative grid size-4 shrink-0 place-items-center">
          <input
            type="checkbox"
            className="peer size-4 appearance-none rounded-[3px] border border-muted-foreground bg-field outline-none checked:border-primary checked:bg-primary focus-ring"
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
    </div>
  );
}

function tooLong(field: string, limit: number) {
  return `${field} exceeds ${limit.toLocaleString()} characters.`;
}

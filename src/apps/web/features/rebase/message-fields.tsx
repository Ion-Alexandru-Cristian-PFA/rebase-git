import { type Ref, useId } from "react";
import {
  CommitDescription,
  CommitSubject,
  joinedDescription,
  type MessageForm,
  rowSubject,
} from "#web/features/working-changes/components/commit-editor.tsx";
import { cn } from "#web/lib/utils.ts";

export function MessageFields({
  ref,
  message,
  readOnly,
  onChange,
}: {
  readonly ref?: Ref<HTMLInputElement>;
  readonly message: string | undefined;
  readonly readOnly: boolean;
  readonly onChange: (message: string) => void;
}) {
  const descriptionId = useId();
  const [subject = "", ...body] = (message ?? "").split("\n");
  const form: MessageForm = {
    draft: { subject, description: body.join("\n").replace(/^\n/, "") },
    editDraft: (next) =>
      onChange(
        next.description
          ? `${next.subject}\n\n${next.description}`
          : next.subject,
      ),
    fieldsReadOnly: readOnly || message === undefined,
  };
  return (
    <div className="flex shrink-0 flex-col gap-2 [@container_plan_(height<22rem)]:flex-1">
      <CommitSubject
        ref={ref}
        className={rowSubject}
        id={`${descriptionId}-subject`}
        descriptionId={descriptionId}
        form={form}
        label="Message subject"
        placeholder="Commit message"
      />
      <CommitDescription
        id={descriptionId}
        className={cn(
          joinedDescription,
          "field-sizing-content max-h-[clamp(6rem,30cqh,12rem)] min-h-24 [@container_plan_(height<22rem)]:min-h-13.5 [@container_plan_(height<22rem)]:max-h-none [@container_plan_(height<22rem)]:flex-1",
        )}
        form={form}
        label="Message body"
      />
    </div>
  );
}

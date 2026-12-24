import type { Ref } from "react";
import { Input } from "#web/components/ui/input.tsx";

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
  const [subject = "", ...body] = (message ?? "").split("\n");
  return (
    <>
      <Input
        ref={ref}
        aria-label="Message subject"
        value={subject}
        readOnly={readOnly || message === undefined}
        maxLength={2000}
        onChange={(event) => onChange([event.target.value, ...body].join("\n"))}
      />
      <textarea
        aria-label="Message body"
        className="h-24 w-full resize-none rounded-control border border-input bg-field p-2 text-control text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        value={body.join("\n").replace(/^\n/, "")}
        readOnly={readOnly || message === undefined}
        maxLength={28000}
        onChange={(event) =>
          onChange(
            event.target.value
              ? `${subject}\n\n${event.target.value}`
              : subject,
          )
        }
      />
    </>
  );
}

import { IconCopy, IconX } from "@tabler/icons-react";
import { Button, buttonVariants } from "#web/components/ui/button.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import {
  commitSubjectId,
  type WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";

export function CommitProgress({
  output,
  cancel,
}: NonNullable<WorkingChangesView["committing"]>) {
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

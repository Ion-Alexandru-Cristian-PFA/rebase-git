import { skipToken } from "@tanstack/react-query";
import { useState } from "react";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "#web/components/ui/dialog.tsx";
import { MessageFields } from "#web/features/rebase/message-fields.tsx";
import {
  isShortcut,
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function RewordDialog({
  commit,
  pushed,
  running,
  reword,
  cancel,
}: {
  readonly commit: string;
  readonly pushed: boolean;
  readonly running: boolean;
  readonly reword: (message: string) => void;
  readonly cancel: () => void;
}) {
  const scope = useRepositoryScope();
  const read = useEnvironmentQuery(
    CommitInspectionApi.messages,
    scope === undefined
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          oids: [commit],
        },
    { changes: "none" },
  );
  const original = read.data?.[0]?.message.trim();
  const [edited, setEdited] = useState<string>();
  const typed = edited ?? original;
  const message = typed?.trim();
  const ready =
    !running &&
    message !== undefined &&
    message !== original &&
    typed?.split("\n")[0]?.trim() !== "";
  const submit = () => {
    if (ready) reword(message);
  };
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !running) cancel();
      }}
    >
      <DialogContent className="max-w-120">
        <form
          className="flex flex-col gap-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !isShortcut("submit", event))
              return;
            event.preventDefault();
            submit();
          }}
        >
          <DialogTitle className="text-control font-semibold">
            Reword commit
          </DialogTitle>
          <MessageFields
            message={typed}
            readOnly={running}
            onChange={setEdited}
          />
          {read.isError ? (
            <p role="alert" className="text-body text-destructive">
              Message unavailable
            </p>
          ) : null}
          {pushed ? (
            <p className="text-body text-muted-foreground">
              It was already pushed, so you'll need to force-push afterwards.
            </p>
          ) : null}
          <div className="flex justify-end gap-1.5">
            <Button
              disabled={running}
              onClick={cancel}
              size="sm"
              type="button"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              aria-keyshortcuts={shortcutAria("submit")}
              disabled={!ready}
              size="sm"
              type="submit"
            >
              {running ? "Rewording" : "Reword"}
              <ShortcutKeys name="submit" />
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

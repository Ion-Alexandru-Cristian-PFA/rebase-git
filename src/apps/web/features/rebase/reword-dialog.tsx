import { skipToken } from "@tanstack/react-query";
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
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function RewordDialog({
  commit,
  edited,
  edit,
  running,
  reword,
  cancel,
}: {
  readonly commit: string;
  readonly edited: string | undefined;
  readonly edit: (message: string) => void;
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
          onSubmit={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !isShortcut("submit", event))
              return;
            event.preventDefault();
            if (!event.repeat) submit();
          }}
        >
          <DialogTitle className="text-control font-semibold">
            Reword <span className="font-mono">{commit.slice(0, 8)}</span>
          </DialogTitle>
          <MessageFields message={typed} readOnly={running} onChange={edit} />
          {read.isError ? (
            <p role="alert" className="text-body text-destructive">
              Message unavailable
            </p>
          ) : null}
          <div className="flex justify-end gap-1.5">
            <Button
              disabled={running}
              onClick={cancel}
              size="sm"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              aria-keyshortcuts={shortcutAria("submit")}
              disabled={!ready}
              onClick={submit}
              size="sm"
            >
              {running ? "Rewording" : "Reword"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

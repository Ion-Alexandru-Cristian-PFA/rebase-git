import { IconAlertTriangle } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import {
  operationHeading,
  operationLabel,
} from "#web/features/operation-recovery/operation-messages.ts";
import {
  showsOperationHeader,
  useOperationRecovery,
} from "#web/features/operation-recovery/use-operation-recovery.ts";

export function OperationChip({
  scope,
  onOpen,
  children,
}: {
  readonly scope: WorktreeScope;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  const { state, writable, execute } = useOperationRecovery(scope);
  const [aborting, setAborting] = useState<string>();
  const { operation } = state;
  if (operation === null || !showsOperationHeader(state)) return children;
  const label = operationLabel(state);
  const abortable = operation.actions.some(
    ({ action, enabled }) => action === "abort" && enabled,
  );
  const unavailable = !writable || state.checking || state.busy;
  return (
    <div className="flex h-8 min-w-0 items-center rounded-control border border-warning/30 bg-warning-surface text-warning">
      <button
        type="button"
        className="flex h-full min-w-0 items-center gap-2 rounded-control px-2.5 text-control font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
        onClick={onOpen}
      >
        <IconAlertTriangle aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate" aria-live="polite" aria-atomic="true">
          {operationHeading(state)}
        </span>
      </button>
      {abortable ? (
        <Button
          size="xs"
          variant="ghost"
          className="mr-1 text-inherit hover:bg-warning/15 hover:text-inherit"
          disabled={unavailable}
          onClick={() => setAborting(operation.revision)}
        >
          Abort
        </Button>
      ) : null}
      {aborting === operation.revision ? (
        <ConfirmNotice
          notice="abort"
          action="Abort"
          disabled={unavailable}
          onCancel={() => setAborting(undefined)}
          onConfirm={() => {
            setAborting(undefined);
            execute("abort", operation.revision);
          }}
          title={`Abort ${label.toLowerCase()}?`}
        >
          Conflict-resolution edits may be lost.
        </ConfirmNotice>
      ) : null}
    </div>
  );
}

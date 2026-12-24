import { IconAlertTriangle } from "@tabler/icons-react";
import { type ReactNode, useRef, useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type { OperationAction } from "#contracts/repository-operations/repository-operations.contract.ts";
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
import { useFocusSurroundings } from "#web/lib/focus.ts";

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
  const shown = operation !== null && showsOperationHeader(state);
  const chip = useRef<HTMLDivElement>(null);
  const [leftHere, setLeftHere] = useState(false);
  useFocusSurroundings(shown, chip, leftHere);
  if (!shown) return children;
  const label = operationLabel(state);
  const offers = (choice: OperationAction) =>
    operation.actions.some(
      ({ action, enabled }) => action === choice && enabled,
    );
  const unavailable = !writable || state.checking || state.busy;
  return (
    <div
      ref={chip}
      className="flex h-8 items-center rounded-control border border-warning/30 bg-warning-surface text-warning"
    >
      <button
        type="button"
        className="flex h-full min-w-36 items-center gap-2 rounded-control px-2.5 text-control font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
        onClick={onOpen}
      >
        <IconAlertTriangle aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate" aria-live="polite" aria-atomic="true">
          {operationHeading(state)}
        </span>
      </button>
      {offers("continue") ? (
        <Button
          size="xs"
          variant="ghost"
          className="mr-1 text-inherit hover:bg-warning/15 hover:text-inherit"
          disabled={unavailable}
          onClick={() => {
            setLeftHere(true);
            execute("continue", operation.revision);
          }}
        >
          Continue
        </Button>
      ) : offers("abort") ? (
        <Button
          size="xs"
          variant="ghost"
          className="mr-1 text-inherit hover:bg-warning/15 hover:text-inherit"
          disabled={unavailable}
          onClick={() => {
            setLeftHere(false);
            setAborting(operation.revision);
          }}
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
            setLeftHere(true);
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

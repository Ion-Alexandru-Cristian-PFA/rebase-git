import { IconPlayerPauseFilled } from "@tabler/icons-react";
import { type ReactNode, useRef } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  operationHeading,
  pausedLabel,
} from "#web/features/operation-recovery/operation-messages.ts";
import {
  showsOperationHeader,
  useOperationRecovery,
} from "#web/features/operation-recovery/use-operation-recovery.ts";
import { useFocusSurroundings } from "#web/lib/focus.ts";

export function OperationChip({
  scope,
  headerVisible,
  onOpen,
  children,
}: {
  readonly scope: WorktreeScope;
  readonly headerVisible: boolean;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  const { state } = useOperationRecovery(scope);
  const paused = showsOperationHeader(state);
  const shown = paused && !headerVisible;
  const chip = useRef<HTMLButtonElement>(null);
  useFocusSurroundings(shown, chip, !headerVisible);
  if (!paused) return children;
  if (!shown) return null;
  const { operation } = state;
  const label =
    operation === null || !state.connected
      ? operationHeading(state).title
      : pausedLabel({
          kind: operation.kind,
          conflicts: operation.unresolvedPaths.length,
        });
  return (
    <Button
      ref={chip}
      className="min-w-36 max-w-xl shrink"
      onClick={onOpen}
      variant="outline"
    >
      <IconPlayerPauseFilled
        aria-hidden="true"
        className="size-3.5 shrink-0 text-warning"
      />
      <span className="truncate" aria-live="polite" aria-atomic="true">
        {label}
      </span>
    </Button>
  );
}

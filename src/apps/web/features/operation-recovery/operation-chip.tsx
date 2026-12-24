import { IconAlertTriangle } from "@tabler/icons-react";
import { type ReactNode, useRef } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import { operationHeading } from "#web/features/operation-recovery/operation-messages.ts";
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
  const { title, status } = operationHeading(state);
  return (
    <button
      ref={chip}
      type="button"
      className="flex h-8 min-w-36 max-w-xl items-center gap-2 rounded-control border border-warning/30 bg-warning-surface px-2.5 text-control font-medium text-warning outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
      onClick={onOpen}
    >
      <IconAlertTriangle aria-hidden="true" className="size-4 shrink-0" />
      <span
        className="flex min-w-0 gap-1.5"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="truncate">{title}</span>
        {status === undefined ? null : (
          <span className="shrink-0">· {status}</span>
        )}
      </span>
    </button>
  );
}

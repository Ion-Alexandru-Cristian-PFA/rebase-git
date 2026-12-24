import { IconCircleFilled } from "@tabler/icons-react";
import { type ReactNode, useRef, useState } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type {
  OperationAction,
  RepositoryOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import {
  operationCommit,
  operationHeading,
  operationKindLabel,
  operationTitle,
} from "#web/features/operation-recovery/operation-messages.ts";
import {
  type OperationRecoveryState,
  showsOperationHeader,
  useOperationRecovery,
} from "#web/features/operation-recovery/use-operation-recovery.ts";
import { useFocusSurroundings } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

export function OperationControls({
  state,
  writable,
  execute,
  refresh,
  className,
  children,
}: {
  readonly state: OperationRecoveryState;
  readonly writable: boolean;
  readonly execute: (action: OperationAction, revision: string) => void;
  readonly refresh: () => void;
  readonly className: string;
  readonly children?: ReactNode;
}) {
  const [confirmation, setConfirmation] = useState<{
    readonly action: OperationAction;
    readonly revision: string;
  } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const { operation } = state;
  const active = operation !== null && operation.kind !== "idle";
  const label = operationKindLabel(operation?.kind ?? "unknown");
  const unavailable =
    !state.connected || state.checking || state.busy || !writable;
  const primary: OperationAction =
    operation?.phase === "empty" ? "skip" : "continue";
  const actions = [
    ...(["abort", "skip"] as const).filter((action) => action !== primary),
    primary,
  ].flatMap(
    (name) => operation?.actions.find(({ action }) => action === name) ?? [],
  );
  const pending =
    confirmation !== null && confirmation.revision === operation?.revision
      ? confirmation
      : null;
  const settle = () => {
    setConfirmation(null);
    root.current?.focus();
  };
  return (
    <div ref={root} tabIndex={-1} className="outline-none">
      {pending && operation ? (
        <Confirmation
          title={confirmationTitle(pending.action, operation)}
          action={pending.action === "abort" ? "Abort" : "Skip"}
          busy={state.busy}
          disabled={unavailable}
          onCancel={settle}
          onConfirm={() => {
            execute(pending.action, pending.revision);
            settle();
          }}
          className="border-t border-border p-3"
        />
      ) : (
        <>
          {confirmation !== null ? (
            <p className="px-3 pb-2 text-meta text-muted-foreground">
              Git state changed. Review the available actions.
            </p>
          ) : null}
          <div className={cn("flex flex-wrap items-center gap-2", className)}>
            {children}
            {state.error !== null ||
            operation?.lock ||
            operation?.kind === "unknown" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!state.connected || state.busy}
                onClick={refresh}
              >
                Check again
              </Button>
            ) : null}
            {active
              ? actions.map(({ action, enabled, reason }) => (
                  <Button
                    key={action}
                    size="xs"
                    variant={action === primary ? "default" : "ghost"}
                    aria-description={reason ?? undefined}
                    disabled={unavailable || !enabled}
                    onClick={() =>
                      action === primary
                        ? execute(action, operation.revision)
                        : setConfirmation({
                            action,
                            revision: operation.revision,
                          })
                    }
                  >
                    {actionLabel(action, operation)}
                  </Button>
                ))
              : null}
          </div>
        </>
      )}
      {operation?.autostash ? (
        <p className="px-3 pb-2 text-meta text-muted-foreground">
          Your uncommitted edits come back when the {label.toLowerCase()} ends.
        </p>
      ) : null}
      {state.error !== null ? (
        <p
          role="alert"
          className="px-3 pb-2 whitespace-pre-wrap break-words text-meta text-destructive"
        >
          {state.error}
        </p>
      ) : null}
    </div>
  );
}

function actionLabel(action: OperationAction, { kind }: RepositoryOperation) {
  if (action === "abort") return "Abort";
  if (action === "continue") return "Continue";
  return kind === "am" ? "Skip patch" : "Skip commit";
}

function confirmationTitle(
  action: OperationAction,
  operation: RepositoryOperation,
) {
  if (action === "abort") {
    const title = operationTitle(operation);
    const lost =
      operation.phase === "edit"
        ? "Everything done since it started"
        : "Conflicts you resolved";
    return `Abort ${title.charAt(0).toLowerCase()}${title.slice(1)}? ${lost} will be lost.`;
  }
  const { kind, branch } = operation;
  const commit =
    operationCommit(operation) ??
    (kind === "am" ? "this patch" : "this commit");
  return kind === "revert"
    ? `Skip reverting ${commit}? It stays in ${branch ?? "HEAD"}.`
    : `Skip ${commit}? ${branch ?? "HEAD"} won't include it.`;
}

export function OperationHeader({ scope }: { readonly scope: WorktreeScope }) {
  const recovery = useOperationRecovery(scope);
  const { state } = recovery;
  const operation = state.operation;
  const shown = operation !== null && showsOperationHeader(state);
  const section = useRef<HTMLElement>(null);
  useFocusSurroundings(shown, section);
  if (!shown) return null;
  const { title, status } = operationHeading(state);
  const stoppedAt =
    operation.kind === "rebase" ? operationCommit(operation) : undefined;
  const reason =
    operation.phase === "ready" || operation.phase === "edit"
      ? operation.actions.find(({ action }) => action === "continue")?.reason
      : null;
  return (
    <section
      ref={section}
      aria-label="Operation"
      className="shrink-0 border-border border-b bg-muted"
    >
      <OperationControls {...recovery} className="min-h-11 px-3 py-1.5">
        <IconCircleFilled
          aria-hidden="true"
          className="size-2 shrink-0 text-warning"
        />
        <h2
          className="flex min-w-48 flex-1 flex-wrap items-baseline gap-x-2 text-meta"
          aria-live="polite"
          aria-atomic="true"
        >
          <span className="min-w-0 truncate font-semibold">{title}</span>
          {stoppedAt === undefined ? null : (
            <span className="min-w-0 truncate text-muted-foreground">
              at {stoppedAt}
            </span>
          )}
          {status === undefined ? null : (
            <span className="shrink-0 text-muted-foreground">{status}</span>
          )}
        </h2>
      </OperationControls>
      {reason ? (
        <p className="px-3 pb-2 text-meta text-muted-foreground">{reason}</p>
      ) : null}
    </section>
  );
}

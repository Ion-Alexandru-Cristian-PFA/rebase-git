import { IconPlayerPauseFilled } from "@tabler/icons-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type {
  OperationAction,
  RepositoryOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import { type Listed, useCommands } from "#web/features/commands/commands.ts";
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
import {
  isReachable,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useShowPanel } from "#web/features/workspace-panel/api.ts";
import { useFocusSurroundings } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

export function OperationControls({
  state,
  writable,
  execute,
  refresh,
  className,
  layout = "panel",
  incomplete = false,
  primaryRef,
  version,
  children,
}: {
  readonly state: OperationRecoveryState;
  readonly writable: boolean;
  readonly execute: (action: OperationAction, revision: string) => void;
  readonly refresh: () => void;
  readonly className?: string | undefined;
  readonly layout?: "panel" | "form";
  readonly incomplete?: boolean;
  readonly primaryRef?: RefObject<HTMLButtonElement | null>;
  readonly version?: string | null;
  readonly children?: ReactNode;
}) {
  const [confirmation, setConfirmation] = useState<{
    readonly action: OperationAction;
    readonly revision: string;
  } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const showChanges = useShowPanel();
  const { operation } = state;
  const active = operation !== null && operation.kind !== "idle";
  const label = operationKindLabel(operation?.kind ?? "unknown");
  const inForm = layout === "form";
  const note = inForm ? "pt-2" : "px-3 pb-2";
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
  const primaryButton = () =>
    root.current?.querySelector<HTMLElement>(
      `[data-operation-action=${primary}]`,
    ) ?? null;
  const goOn = (paused: RepositoryOperation): readonly Listed[] => {
    const shown = isReachable(primaryButton());
    if (
      !actions.some(({ action, enabled }) => action === primary && enabled) ||
      (shown && primaryRef !== undefined)
    )
      return [];
    const name =
      primary === "continue"
        ? continueLabel(paused)
        : actionLabel(primary, paused);
    return [
      {
        id: `operation.${primary}`,
        label: shown ? name : `${name}…`,
        enabled: !unavailable,
        target: paused.revision,
        run: () => {
          if (shown) return execute(primary, paused.revision);
          flushSync(() => showChanges({ type: "open", kind: "changes" }));
          primaryButton()?.focus();
        },
      },
    ];
  };
  useCommands("operation", () =>
    inForm && active && operation !== undefined && pending === null
      ? actions
          .filter(({ action, enabled }) => action !== primary && enabled)
          .toReversed()
          .map(
            ({ action }): Listed => ({
              id: `operation.${action}`,
              label: `${action === "abort" ? `Abort ${label.toLowerCase()}` : actionLabel(action, operation)}…`,
              enabled: !unavailable,
              danger: true,
              target: operation.revision,
              run: () => {
                showChanges({ type: "open", kind: "changes" });
                setConfirmation({ action, revision: operation.revision });
              },
            }),
          )
          .concat(goOn(operation))
      : [],
  );
  const perform: typeof execute = (action, revision) => {
    setConfirmation(null);
    execute(action, revision);
  };
  const settle = () => {
    setConfirmation(null);
    root.current?.focus();
  };
  return (
    <div ref={root} tabIndex={-1} className="min-w-0 outline-none">
      {pending && operation ? (
        <Confirmation
          title={question(pending.action, operation)}
          {...(pending.action === "abort"
            ? { action: `Abort ${label.toLowerCase()}` }
            : { action: actionLabel(pending.action, operation) })}
          busy={state.busy}
          disabled={unavailable}
          onCancel={() => {
            flushSync(settle);
            root.current
              ?.querySelector<HTMLElement>(
                `[data-operation-action=${pending.action}]`,
              )
              ?.focus();
          }}
          onConfirm={() => {
            execute(pending.action, pending.revision);
            settle();
          }}
          size={inForm ? "default" : "xs"}
          className={inForm ? "pl-3" : "border-t border-border p-3"}
        />
      ) : (
        <>
          {confirmation !== null ? (
            <p className={cn(note, "text-meta text-muted-foreground")}>
              Git state changed.
            </p>
          ) : null}
          <div className={cn("flex flex-wrap items-center gap-2", className)}>
            {children}
            {state.error !== null ||
            operation?.lock ||
            operation?.kind === "unknown" ? (
              <Button
                size={inForm ? "default" : "xs"}
                variant="outline"
                disabled={!state.connected || state.busy}
                onClick={() => {
                  setConfirmation(null);
                  refresh();
                }}
              >
                Check again
              </Button>
            ) : null}
            {active
              ? actions.map(({ action, enabled, reason }) => (
                  <Button
                    key={action}
                    {...(action === primary && primaryRef !== undefined
                      ? {
                          ref: primaryRef,
                          "aria-keyshortcuts": shortcutAria("submit"),
                          "data-command-target": `${operation.revision}${version ?? ""}`,
                        }
                      : {})}
                    size={inForm ? "default" : "sm"}
                    variant={
                      action !== primary
                        ? "ghost"
                        : (inForm && operation.phase === "edit") ||
                            (action === "continue" && incomplete)
                          ? "outline"
                          : "default"
                    }
                    aria-description={reason ?? undefined}
                    data-operation-action={action}
                    disabled={unavailable || !enabled}
                    onClick={() =>
                      action === primary
                        ? perform(action, operation.revision)
                        : setConfirmation({
                            action,
                            revision: operation.revision,
                          })
                    }
                  >
                    {inForm && action === "continue"
                      ? `${continueLabel(operation)}${incomplete ? "…" : ""}`
                      : `${actionLabel(action, operation)}${action === primary ? "" : "…"}`}
                  </Button>
                ))
              : null}
          </div>
        </>
      )}
      {operation?.autostash ? (
        <p className={cn(note, "text-meta text-muted-foreground")}>
          Local changes autostashed.
        </p>
      ) : null}
      {state.error !== null ? (
        <p
          role="alert"
          className={cn(
            note,
            "whitespace-pre-wrap break-words text-meta text-destructive",
          )}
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

function continueLabel({ kind }: RepositoryOperation) {
  if (kind === "merge") return "Commit merge";
  return kind === "am"
    ? "Continue"
    : `Continue ${operationKindLabel(kind).toLowerCase()}`;
}

function question(action: OperationAction, operation: RepositoryOperation) {
  if (action === "abort") {
    const title = operationTitle(operation);
    return `Abort ${title.charAt(0).toLowerCase()}${title.slice(1)}?`;
  }
  const commit =
    operationCommit(operation) ??
    (operation.kind === "am" ? "this patch" : "this commit");
  return operation.kind === "revert"
    ? `Skip reverting ${commit}?`
    : `Skip ${commit}?`;
}

export function OperationHeader({ scope }: { readonly scope: WorktreeScope }) {
  const recovery = useOperationRecovery(scope);
  const { state } = recovery;
  const operation = state.operation;
  const shown = operation !== null && showsOperationHeader(state);
  const section = useRef<HTMLElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  useShortcut("submit", continueButton);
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
      className="shrink-0 border-border border-b bg-background"
    >
      <OperationControls
        {...recovery}
        className="min-h-11 py-1.5 pr-2 pl-3"
        {...(operation.phase === "edit" ? {} : { primaryRef: continueButton })}
      >
        <IconPlayerPauseFilled
          aria-hidden="true"
          className="size-3.5 shrink-0 text-warning"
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
            <span className="shrink-0 text-warning">{status}</span>
          )}
        </h2>
      </OperationControls>
      {reason ? (
        <p className="px-3 pb-2 text-meta text-muted-foreground">{reason}</p>
      ) : null}
    </section>
  );
}

import { IconChevronRight } from "@tabler/icons-react";
import { Fragment, type ReactNode } from "react";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSubmenu,
  ContextMenuSubmenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import { isPressed, keyLabel } from "#web/lib/keys.ts";
import { revealHiddenOption } from "#web/lib/reveal-option.ts";
import { cn } from "#web/lib/utils.ts";

export interface Action<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly enabled: boolean;
  readonly reason?: string;
  readonly pending?: boolean;
  readonly detail?: ReactNode;
  readonly icon?: ReactNode;
  readonly keys?: readonly string[];
  readonly group?: "operation" | "edit" | "leave" | "delete";
  readonly danger?: boolean;
  readonly takesFocus?: boolean;
  readonly onHighlight?: (highlighted: boolean) => void;
  readonly submenu?: {
    readonly actions: readonly Action<Id>[];
    readonly lead?: ReactNode;
  };
  readonly run: () => void;
}

export function ActionMenuItems({
  actions: listed,
  keys = true,
  onRun,
}: {
  readonly actions: readonly Action[] | (() => readonly Action[]);
  readonly keys?: boolean;
  readonly onRun?: (action: Action) => void;
}) {
  const actions = typeof listed === "function" ? listed() : listed;
  return actions.map((action, index) => {
    const previous = actions[index - 1];
    const danger =
      (action.group === "delete" || action.danger) && action.enabled
        ? "text-destructive data-highlighted:text-destructive"
        : undefined;
    const hint = action.enabled
      ? (action.detail ??
        (keys && action.keys?.[0] ? keyLabel(action.keys[0]) : undefined))
      : action.reason;
    const label = (
      <>
        {action.icon}
        <span className="min-w-0 flex-1 truncate">{action.label}</span>
      </>
    );
    const hinted =
      hint === undefined ? null : (
        <span
          className={cn(
            "shrink-0 pl-4 whitespace-nowrap text-meta",
            action.enabled
              ? "text-muted-foreground"
              : "text-placeholder dark:text-inherit",
          )}
        >
          {hint}
        </span>
      );
    return (
      <Fragment key={action.id}>
        {previous !== undefined && previous.group !== action.group ? (
          <ContextMenuSeparator />
        ) : null}
        {action.submenu === undefined ? (
          <ContextMenuItem
            className={danger}
            disabled={!action.enabled}
            onFocus={() => action.onHighlight?.(true)}
            onBlur={() => action.onHighlight?.(false)}
            onClick={() => {
              onRun?.(action);
              action.run();
            }}
          >
            {label}
            {hinted}
          </ContextMenuItem>
        ) : (
          <ContextMenuSubmenu disabled={!action.enabled}>
            <ContextMenuSubmenuTrigger
              className={danger}
              onFocus={() => action.onHighlight?.(true)}
              onBlur={() => action.onHighlight?.(false)}
            >
              {label}
              {hinted}
              {action.enabled ? (
                <IconChevronRight
                  aria-hidden="true"
                  className="size-3.5 text-muted-foreground"
                />
              ) : null}
            </ContextMenuSubmenuTrigger>
            <ContextMenuContent
              submenu
              className="max-h-[min(24rem,var(--available-height))] w-max min-w-40 max-w-md overflow-y-auto"
            >
              {action.submenu.lead}
              <ActionMenuItems
                actions={action.submenu.actions}
                keys={keys}
                {...(onRun === undefined ? {} : { onRun })}
              />
            </ContextMenuContent>
          </ContextMenuSubmenu>
        )}
      </Fragment>
    );
  });
}

export function submenu<Id extends string>(
  parent: Pick<Action<Id>, "id" | "label" | "group">,
  choices: readonly Action<Id>[],
): Action<Id> {
  const enabled = choices.some((choice) => choice.enabled);
  const reason = enabled ? undefined : choices[0]?.reason;
  return {
    ...parent,
    enabled,
    ...(reason === undefined ? {} : { reason }),
    run: () => undefined,
    submenu: { actions: choices },
  };
}

export function runAction(action: Action | undefined): boolean {
  if (action?.enabled) action.run();
  return action !== undefined;
}

export function runKeyAction(
  actions: readonly Action[],
  event: Parameters<typeof isPressed>[1] & {
    readonly repeat: boolean;
    readonly target: EventTarget | null;
  },
  row: Element | null = event.target instanceof Element ? event.target : null,
) {
  const action = keyAction(actions, event);
  if (action === undefined) return false;
  if (!event.repeat && !revealHiddenOption(row)) runAction(action);
  return true;
}

export function keyAction(
  actions: readonly Action[],
  event: Parameters<typeof isPressed>[1],
) {
  return everyAction(actions).find((action) =>
    action.keys?.some((keys) => isPressed(keys, event)),
  );
}

export function everyAction<Id extends string>(
  actions: readonly Action<Id>[],
): readonly Action<Id>[] {
  return actions.flatMap((action) => [
    action,
    ...everyAction(action.submenu?.actions ?? []),
  ]);
}

export function replaceRuns<Id extends string>(
  actions: readonly Action<Id>[],
  run: (action: Action<Id>) => () => void,
): readonly Action<Id>[] {
  return actions.map((action) => ({
    ...action,
    run: run(action),
    ...(action.submenu === undefined
      ? {}
      : { submenu: { actions: replaceRuns(action.submenu.actions, run) } }),
  }));
}

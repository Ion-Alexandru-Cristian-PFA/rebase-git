import { useRef } from "react";
import type {
  OperationAction,
  RepositoryOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";

export function OperationActionsMenu({
  operation,
  primary,
  disabled,
  choose,
}: {
  readonly operation: RepositoryOperation;
  readonly primary: OperationAction;
  readonly disabled: boolean;
  readonly choose: (action: OperationAction) => void;
}) {
  const chosen = useRef(false);
  const actions = operation.actions.filter(
    (action) => action.action !== "continue" && action.action !== primary,
  );
  if (actions.length === 0) return null;
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) chosen.current = false;
      }}
    >
      <DropdownMenuTrigger
        render={<Button size="xs" variant="ghost" />}
        disabled={disabled}
      >
        Actions
      </DropdownMenuTrigger>
      <DropdownMenuContent finalFocus={() => !chosen.current} className="w-44">
        {actions.map(({ action, enabled, reason }) => (
          <DropdownMenuItem
            key={action}
            disabled={!enabled}
            aria-description={reason ?? undefined}
            onClick={() => {
              chosen.current = true;
              choose(action);
            }}
            className={
              action === "abort"
                ? "text-destructive data-highlighted:text-destructive"
                : ""
            }
          >
            {action === "skip"
              ? operation.kind === "am"
                ? "Skip patch…"
                : "Skip commit…"
              : "Abort…"}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

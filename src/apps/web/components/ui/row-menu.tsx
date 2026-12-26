import { type JSX, useRef } from "react";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "#web/components/ui/context-menu.tsx";

export function RowMenu({
  actions,
  children,
}: {
  readonly actions: () => readonly Action[];
  readonly children: JSX.Element;
}) {
  const acted = useRef(false);
  return (
    <ContextMenu
      onOpenChange={(open, details) => {
        if (!open) return;
        if (actions().length === 0) details.cancel();
        acted.current = false;
      }}
    >
      <ContextMenuTrigger render={children} />
      <ContextMenuContent
        className="w-max min-w-64 max-w-md"
        finalFocus={() => !acted.current}
      >
        <ActionMenuItems
          actions={actions}
          onRun={(action) => {
            acted.current = action.takesFocus ?? action.group !== undefined;
          }}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

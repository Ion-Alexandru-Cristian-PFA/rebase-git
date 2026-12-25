"use client";

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { createContext, type SyntheticEvent, use, useState } from "react";
import { cn } from "#web/lib/utils.ts";

type ContextMenuActions = ContextMenuPrimitive.Root.Actions;

interface MenuPlace {
  readonly row: DOMRect | undefined;
  readonly point: (row: DOMRect | undefined) => void;
}

const MenuPlaceContext = createContext<MenuPlace>({
  row: undefined,
  point: () => undefined,
});

function ContextMenu(props: ContextMenuPrimitive.Root.Props) {
  const [row, point] = useState<DOMRect>();
  return (
    <MenuPlaceContext value={{ row, point }}>
      <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
    </MenuPlaceContext>
  );
}

function ContextMenuTrigger({
  onContextMenuCapture,
  onTouchStartCapture,
  ...props
}: ContextMenuPrimitive.Trigger.Props) {
  const { point } = use(MenuPlaceContext);
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      onContextMenuCapture={(event) => {
        point(rowUnder(event, event.clientX));
        onContextMenuCapture?.(event);
      }}
      onTouchStartCapture={(event) => {
        point(undefined);
        onTouchStartCapture?.(event);
      }}
      {...props}
    />
  );
}

function rowUnder({ target }: SyntheticEvent, x: number) {
  const row =
    target instanceof Element
      ? target.closest(
          "[role=row], [role=option], [role=treeitem], [data-file-row], tr",
        )
      : null;
  if (row === null) return undefined;
  const { top, height } = row.getBoundingClientRect();
  return new DOMRect(x, top, 0, height);
}

function ContextMenuContent({
  children,
  className,
  submenu = false,
  ...props
}: ContextMenuPrimitive.Popup.Props & { readonly submenu?: boolean }) {
  const { row } = use(MenuPlaceContext);
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Positioner
        className="isolate z-110 outline-none"
        {...(submenu
          ? { side: "right" as const, sideOffset: 4, alignOffset: -5 }
          : row === undefined
            ? {}
            : {
                anchor: { getBoundingClientRect: () => row },
                side: "bottom" as const,
                sideOffset: 2,
              })}
      >
        <ContextMenuPrimitive.Popup
          className={cn("w-50 elevation-menu p-1 outline-none", className)}
          data-slot="context-menu-content"
          {...props}
        >
          {children}
        </ContextMenuPrimitive.Popup>
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuItem({
  className,
  ...props
}: ContextMenuPrimitive.Item.Props) {
  return (
    <ContextMenuPrimitive.Item
      className={cn(
        "flex h-7 cursor-default items-center gap-2 rounded-control px-2 text-body text-foreground outline-none pointer-coarse:h-8 select-none data-disabled:pointer-events-none data-disabled:text-(--disabled) data-highlighted:bg-accent",
        className,
      )}
      data-slot="context-menu-item"
      {...props}
    />
  );
}

function ContextMenuSubmenuTrigger({
  className,
  ...props
}: ContextMenuPrimitive.SubmenuTrigger.Props) {
  return (
    <ContextMenuPrimitive.SubmenuTrigger
      className={cn(
        "flex h-7 cursor-default items-center gap-2 rounded-control px-2 text-body text-foreground outline-none pointer-coarse:h-8 select-none data-disabled:pointer-events-none data-disabled:text-(--disabled) data-highlighted:bg-accent data-popup-open:bg-accent",
        className,
      )}
      data-slot="context-menu-submenu-trigger"
      {...props}
    />
  );
}

function ContextMenuSeparator({
  className,
  ...props
}: ContextMenuPrimitive.Separator.Props) {
  return (
    <ContextMenuPrimitive.Separator
      className={cn("mx-1 my-1 h-px bg-border", className)}
      data-slot="context-menu-separator"
      {...props}
    />
  );
}

const ContextMenuSubmenu = ContextMenuPrimitive.SubmenuRoot;

function isContextMenuKey(event: {
  readonly key: string;
  readonly shiftKey: boolean;
}) {
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}

function openContextMenuAt(element: Element | null) {
  if (element === null) return;
  const bounds = element.getBoundingClientRect();
  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      clientX: bounds.left + 32,
      clientY: bounds.bottom,
    }),
  );
}

export {
  ContextMenu,
  type ContextMenuActions,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSubmenu,
  ContextMenuSubmenuTrigger,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
};

import type { ReactNode } from "react";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import {
  fileListShare,
  useFileListWidth,
} from "#web/features/file-diff/file-list-width.ts";
import { cn } from "#web/lib/utils.ts";

export function ListSplit({
  id,
  handle,
  list,
  narrow = false,
  children,
}: {
  readonly narrow?: boolean;
  readonly id: string;
  readonly handle: string;
  readonly list: ReactNode;
  readonly children: ReactNode;
}) {
  const { panel, group, onLayoutChanged } = useFileListWidth();
  return (
    <ResizablePanelGroup
      orientation="horizontal"
      elementRef={group}
      onLayoutChanged={onLayoutChanged}
      className={cn(
        "min-h-0 flex-1",
        narrow &&
          list !== null &&
          "grid! grid-rows-[minmax(0,1fr)] [&>[id$=-content]]:hidden! [&>[role=separator]]:hidden",
      )}
    >
      {list === null ? null : (
        <>
          <ResizablePanel
            id={`${id}-list`}
            panelRef={panel}
            defaultSize={fileListShare}
            groupResizeBehavior="preserve-pixel-size"
            minSize="12.5rem"
            maxSize="26rem"
          >
            {list}
          </ResizablePanel>
          <ResizableHandle aria-label={handle} />
        </>
      )}
      <ResizablePanel id={`${id}-content`} minSize="12rem">
        {children}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

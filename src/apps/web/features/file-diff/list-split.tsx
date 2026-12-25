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
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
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
  const newUi = useNewUi();
  const { panel, group, onLayoutChanged } = useFileListWidth(newUi);
  const content = (
    <ResizablePanel
      id={`${id}-content`}
      defaultSize={newUi ? undefined : "70%"}
      minSize="12rem"
    >
      {children}
    </ResizablePanel>
  );
  const separator = <ResizableHandle aria-label={handle} />;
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
      {newUi ? null : content}
      {list === null ? null : (
        <>
          {newUi ? null : separator}
          <ResizablePanel
            id={`${id}-list`}
            panelRef={panel}
            defaultSize={newUi ? fileListShare : "21rem"}
            groupResizeBehavior="preserve-pixel-size"
            minSize="12.5rem"
            maxSize="26rem"
          >
            <div className={cn("h-full", !newUi && "border-border border-l")}>
              {list}
            </div>
          </ResizablePanel>
          {newUi ? separator : null}
        </>
      )}
      {newUi ? content : null}
    </ResizablePanelGroup>
  );
}

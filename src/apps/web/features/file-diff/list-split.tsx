import type { ReactNode } from "react";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { cn } from "#web/lib/utils.ts";

export function ListSplit({
  id,
  handle,
  list,
  children,
}: {
  readonly id: string;
  readonly handle: string;
  readonly list: ReactNode;
  readonly children: ReactNode;
}) {
  const newUi = useNewUi();
  const content = (
    <ResizablePanel id={`${id}-content`} defaultSize="70%" minSize="12rem">
      {children}
    </ResizablePanel>
  );
  const separator = <ResizableHandle aria-label={handle} />;
  return (
    <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
      {newUi ? null : content}
      {list === null ? null : (
        <>
          {newUi ? null : separator}
          <ResizablePanel
            id={`${id}-list`}
            defaultSize={newUi ? "18rem" : "21rem"}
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

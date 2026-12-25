import { type ReactNode, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { z } from "zod";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { rootFontSize } from "#web/lib/root-font-size.ts";
import { useStoredStore } from "#web/platform/store/stored-store.ts";

const sidebarWidth = { collapsed: 3, initial: 16, min: 13, max: 25 };

const savedSidebar = z.object({
  collapsed: z.boolean().optional(),
  width: z.number().min(sidebarWidth.min).max(sidebarWidth.max),
});

function decodeSidebar(value: unknown): z.infer<typeof savedSidebar> {
  const saved = savedSidebar.safeParse(value);
  return saved.success ? saved.data : { width: sidebarWidth.initial };
}

export interface SidebarPanel {
  readonly collapsed: boolean;
  readonly collapse?: () => void;
  readonly expand?: () => void;
}

export function ApplicationLayout({
  sidebar,
  repositorySettings,
  settings,
  children,
}: {
  readonly sidebar: (panel: SidebarPanel) => ReactNode;
  readonly repositorySettings: ReactNode;
  readonly settings: ReactNode;
  readonly children: ReactNode;
}) {
  const newUi = useNewUi();
  const saved = useStoredStore("rebase:projects-sidebar:v1", decodeSidebar);
  const { collapsed: startsCollapsed = false, width } = saved.getSnapshot();
  const [collapsed, setCollapsed] = useState(startsCollapsed);
  const sidebarRef = usePanelRef();
  const panel: SidebarPanel = {
    collapsed,
    collapse: () => {
      sidebarRef.current?.collapse();
      saved.set({ ...saved.getSnapshot(), collapsed: true });
    },
    expand: () => {
      sidebarRef.current?.resize(`${saved.getSnapshot().width}rem`);
      saved.set({ ...saved.getSnapshot(), collapsed: false });
    },
  };
  const saveDraggedSidebar = () => {
    const dragged = sidebarRef.current;
    if (dragged === null) return;
    const width = dragged.getSize().inPixels / rootFontSize();
    saved.set(
      dragged.isCollapsed()
        ? { ...saved.getSnapshot(), collapsed: true }
        : decodeSidebar({ collapsed: false, width }),
    );
  };
  const settingsOpen = settings !== undefined;
  const repositorySettingsOpen = repositorySettings !== undefined;
  const repository = (
    <>
      <div
        className={`h-full ${repositorySettingsOpen ? "hidden" : ""}`}
        inert={repositorySettingsOpen}
      >
        {children}
      </div>
      {repositorySettings}
    </>
  );
  return (
    <div className="h-svh min-h-80 w-full overflow-hidden bg-background">
      <section
        aria-label="Rebase application"
        className="h-full overflow-hidden bg-background"
      >
        <div className={`h-full ${settingsOpen ? "hidden" : ""}`}>
          {newUi ? (
            <div className="flex h-full min-h-0">
              <div className="w-12 shrink-0">
                {sidebar({ collapsed: true })}
              </div>
              <div className="h-full min-w-0 flex-1">{repository}</div>
            </div>
          ) : (
            <ResizablePanelGroup
              className="h-full min-h-0"
              onLayoutChanged={(_, { isUserInteraction }) => {
                if (isUserInteraction) saveDraggedSidebar();
              }}
              orientation="horizontal"
            >
              <ResizablePanel
                collapsedSize={`${sidebarWidth.collapsed}rem`}
                collapsible
                defaultSize={`${startsCollapsed ? sidebarWidth.collapsed : width}rem`}
                groupResizeBehavior="preserve-pixel-size"
                id="projects"
                maxSize={`${sidebarWidth.max}rem`}
                minSize={`${sidebarWidth.min}rem`}
                onResize={() =>
                  setCollapsed(sidebarRef.current?.isCollapsed() ?? false)
                }
                panelRef={sidebarRef}
              >
                {sidebar(panel)}
              </ResizablePanel>
              <ResizableHandle className="bg-transparent after:w-2 focus-visible:ring-primary/40" />
              <ResizablePanel
                className="rounded-none"
                id="repository"
                minSize="40%"
              >
                {repository}
              </ResizablePanel>
            </ResizablePanelGroup>
          )}
        </div>
        {settings}
      </section>
    </div>
  );
}

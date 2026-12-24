import {
  IconGitCommit,
  IconPencil,
  type TablerIcon,
} from "@tabler/icons-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { usePanelRef } from "react-resizable-panels";
import type { Screens } from "#web/app/workspace/use-screens.ts";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import { TerminalSplit } from "#web/features/terminal/terminal-panel.tsx";
import type { Terminals } from "#web/features/terminal/use-terminals.ts";
import { useChangedFileCount } from "#web/features/working-changes/hooks/use-working-changes.ts";
import { WorkspacePanelLauncher } from "#web/features/workspace-panel/components/workspace-panel-launcher.tsx";
import {
  WorkspacePanelTabs,
  type WorkspacePanelTabsProps,
} from "#web/features/workspace-panel/components/workspace-panel-tabs.tsx";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { PanelSessionTarget } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";
import { widthLimits } from "#web/features/workspace-panel/workspace-panel-state.ts";
import { cn } from "#web/lib/utils.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";

const detailsHeight = createStoredStore("rebase:commit-details:v1", (saved) =>
  typeof saved === "number" && saved >= 15 && saved <= 85 ? saved : 55,
);

const { initial, min, max } = widthLimits.sidebar;

export const branchesWidth = createStoredStore(
  "rebase:branches-width:v1",
  (saved) =>
    typeof saved === "number" && saved >= min && saved <= max ? saved : initial,
);

export function ScreensLayout({
  screens,
  topBar,
  branches,
  graph,
  panel,
  terminals,
}: {
  readonly screens: Screens;
  readonly topBar: ReactNode;
  readonly branches: ReactNode;
  readonly graph: ReactNode;
  readonly panel: WorkspacePanelTabsProps;
  readonly terminals: Terminals;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  return (
    <div className="@container/workspace flex h-full min-h-0 flex-col">
      {topBar}
      <ResizablePanelGroup
        className="min-h-0 flex-1"
        elementRef={groupRef}
        onLayoutChanged={({ branches = 0 }, { isUserInteraction }) => {
          const group = groupRef.current;
          if (!isUserInteraction || group === null) return;
          const width = (branches / 100) * group.offsetWidth;
          branchesWidth.set(
            Math.min(max, Math.max(min, width / rootFontSize())),
          );
        }}
        orientation="horizontal"
      >
        <ResizablePanel
          defaultSize={`${branchesWidth.getSnapshot()}rem`}
          groupResizeBehavior="preserve-pixel-size"
          id="branches"
          maxSize={`${max}rem`}
          minSize={`${min}rem`}
        >
          <div className="flex h-full min-h-0 flex-col bg-sidebar">
            <ScreenList screens={screens} />
            <div className="min-h-0 flex-1">{branches}</div>
          </div>
        </ResizablePanel>
        <ResizableHandle
          aria-label="Resize branches sidebar"
          className="z-10 bg-transparent after:w-2 focus-visible:ring-primary/40"
        />
        <ResizablePanel id="screens" minSize="20rem">
          <TerminalSplit terminals={terminals}>
            <main
              aria-label="Repository workspace"
              className="relative h-full bg-repository"
            >
              <Screen shown={screens.screen === "commits"}>
                <CommitsScreen
                  graph={graph}
                  panel={{ ...panel, shown: screens.tab }}
                />
              </Screen>
              <Screen shown={screens.screen === "changes"}>
                <ChangesScreen />
              </Screen>
            </main>
          </TerminalSplit>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

function Screen({
  shown,
  children,
}: {
  readonly shown: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn("absolute inset-0 min-w-0", !shown && "invisible")}
      inert={!shown}
    >
      {children}
    </div>
  );
}

function ChangesScreen() {
  const { session, state } = useWorkspacePanel();
  return state.tabs.includes("changes") ? (
    <PanelSessionTarget session={session} tab="changes">
      {undefined}
    </PanelSessionTarget>
  ) : null;
}

function CommitsScreen({
  graph,
  panel,
}: {
  readonly graph: ReactNode;
  readonly panel: WorkspacePanelTabsProps;
}) {
  const details = usePanelRef();
  const { launcherRef, settleFocus } = useWorkspacePanel();
  const closed = panel.shown === null;
  const wasClosed = useRef(closed);
  useLayoutEffect(() => {
    if (
      closed &&
      !wasClosed.current &&
      document.activeElement === document.body
    )
      launcherRef.current?.focus();
    wasClosed.current = closed;
  }, [closed, launcherRef]);
  useLayoutEffect(() => {
    if (closed) settleFocus();
  });
  return (
    <ResizablePanelGroup
      onLayoutChanged={(_, { isUserInteraction }) => {
        const height = details.current?.getSize().asPercentage;
        if (isUserInteraction && height !== undefined)
          detailsHeight.set(Math.round(height * 10) / 10);
      }}
      orientation="vertical"
    >
      <ResizablePanel id="commit-graph" minSize="15%">
        <div className="flex h-full flex-col">
          <div className="min-h-0 flex-1">{graph}</div>
          {closed ? (
            <div className="flex h-8 shrink-0 items-center border-border border-t bg-background px-2">
              <WorkspacePanelLauncher />
            </div>
          ) : null}
        </div>
      </ResizablePanel>
      {closed ? null : (
        <>
          <ResizableHandle
            aria-label="Resize details"
            className="z-10 focus-visible:ring-primary/40"
          />
          <ResizablePanel
            defaultSize={`${detailsHeight.getSnapshot()}%`}
            id="commit-details"
            minSize="18rem"
            panelRef={details}
          >
            <aside aria-label="Details" className="h-full min-h-0">
              <WorkspacePanelTabs {...panel} />
            </aside>
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  );
}

function ScreenList({ screens }: { readonly screens: Screens }) {
  const changedFiles = useChangedFileCount();
  return (
    <nav
      aria-label="Screens"
      className="flex shrink-0 flex-col gap-0.5 border-sidebar-border/50 border-r border-b p-2"
    >
      <ScreenButton
        current={screens.screen === "changes"}
        Icon={IconPencil}
        label="Changes"
        onSelect={screens.showChanges}
      >
        {changedFiles === 0 ? null : (
          <span className="text-meta tabular-nums">
            {changedFiles.toLocaleString()}
          </span>
        )}
      </ScreenButton>
      <ScreenButton
        current={screens.screen === "commits"}
        Icon={IconGitCommit}
        label="Commits"
        onSelect={screens.showCommits}
      />
    </nav>
  );
}

function ScreenButton({
  current,
  Icon,
  label,
  onSelect,
  children,
}: {
  readonly current: boolean;
  readonly Icon: TablerIcon;
  readonly label: string;
  readonly onSelect: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <button
      aria-current={current ? "page" : undefined}
      className="flex h-8 items-center gap-2.5 rounded-control px-2.5 text-left text-body text-muted-foreground outline-none hover:bg-sidebar-accent/75 hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/40 aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground"
      onClick={onSelect}
      type="button"
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {children}
    </button>
  );
}

function rootFontSize() {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
}

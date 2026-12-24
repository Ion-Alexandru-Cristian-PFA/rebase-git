import {
  IconArrowsDiagonal,
  IconArrowsDiagonalMinimize2,
  IconGitCommit,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconPencil,
  type TablerIcon,
} from "@tabler/icons-react";
import {
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { usePanelRef } from "react-resizable-panels";
import type { Screens } from "#web/app/workspace/use-screens.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import { type RefIntent, refIntents } from "#web/features/refs/ref-intents.ts";
import {
  ShortcutKeys,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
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
import {
  type ScreenName,
  widthLimits,
} from "#web/features/workspace-panel/workspace-panel-state.ts";
import { useListener } from "#web/lib/listener-bus.ts";
import { rootFontSize } from "#web/lib/root-font-size.ts";
import { cn } from "#web/lib/utils.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const detailsHeight = createStoredStore("rebase:commit-details:v1", (saved) =>
  typeof saved === "number" && saved >= 15 && saved <= 85 ? saved : 55,
);

const { initial, min, max } = widthLimits.sidebar;
const collapsedWidth = 3;

const branchesWidth = createStoredStore("rebase:branches-width:v1", (saved) =>
  typeof saved === "number" && saved >= min && saved <= max ? saved : initial,
);

const branchesHidden = createStoredStore(
  "rebase:branches-hidden:v1",
  (saved) => saved === true,
);

export type BranchesPanel = ReturnType<typeof useBranchesPanel>;

export function useBranchesPanel() {
  const [hidden, setHidden] = useState(branchesHidden.getSnapshot);
  const width = useStore(branchesWidth);
  const panelRef = usePanelRef();
  const content = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const toggle = () => {
    if (hidden) panelRef.current?.resize(`${width}rem`);
    else {
      if (content.current?.contains(document.activeElement))
        toggleRef.current?.focus();
      panelRef.current?.collapse();
    }
    branchesHidden.set(!hidden);
  };
  useListener(refIntents, (intent) => {
    if (!hidden || !opensNameField(intent)) return;
    toggle();
    setHidden(false);
  });
  useShortcut("branches", toggleRef);
  return {
    content,
    hidden,
    panelRef,
    onResize: () => setHidden(panelRef.current?.isCollapsed() ?? false),
    toggle,
    toggleRef,
    width: hidden ? min : width,
  };
}

export function BranchesToggle({
  sidebar,
}: {
  readonly sidebar: BranchesPanel;
}) {
  const Icon = sidebar.hidden
    ? IconLayoutSidebarLeftExpand
    : IconLayoutSidebarLeftCollapse;
  return (
    <Button
      aria-expanded={!sidebar.hidden}
      aria-keyshortcuts={shortcutAria("branches")}
      aria-label={sidebar.hidden ? "Show branches" : "Hide branches"}
      className="border-0 bg-transparent shadow-none aria-expanded:bg-transparent"
      onClick={sidebar.toggle}
      ref={sidebar.toggleRef}
      size="icon-sm"
      variant="ghost"
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}

function opensNameField(intent: RefIntent) {
  return (
    intent._tag === "DraftRef" ||
    (intent._tag === "RunRefAction" &&
      (intent.id === "newBranch" ||
        intent.id === "rename" ||
        intent.id === "setUpstream"))
  );
}

export function ScreensLayout({
  sidebar,
  screens,
  topBar,
  branches,
  focusGraph,
  graph,
  panel,
  terminals,
}: {
  readonly sidebar: BranchesPanel;
  readonly screens: Screens;
  readonly topBar: ReactNode;
  readonly branches: ReactNode;
  readonly focusGraph: () => void;
  readonly graph: ReactNode;
  readonly panel: WorkspacePanelTabsProps;
  readonly terminals: Terminals;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLElement>(null);
  const focusCommits = () => {
    if (detailsRef.current?.dataset.expanded === undefined) focusGraph();
    else detailsRef.current.focus();
  };
  return (
    <div className="@container/workspace flex h-full min-h-0 flex-col">
      {topBar}
      <ResizablePanelGroup
        className="min-h-0 flex-1"
        elementRef={groupRef}
        onLayoutChanged={({ branches = 0 }, { isUserInteraction }) => {
          const group = groupRef.current;
          if (!isUserInteraction || group === null) return;
          const width = ((branches / 100) * group.offsetWidth) / rootFontSize();
          const hidden = sidebar.panelRef.current?.isCollapsed() ?? false;
          branchesHidden.set(hidden);
          if (!hidden) branchesWidth.set(Math.min(max, Math.max(min, width)));
        }}
        orientation="horizontal"
      >
        <ResizablePanel
          collapsedSize={`${collapsedWidth}rem`}
          collapsible
          defaultSize={`${branchesHidden.getSnapshot() ? collapsedWidth : branchesWidth.getSnapshot()}rem`}
          groupResizeBehavior="preserve-pixel-size"
          id="branches"
          maxSize={`${max}rem`}
          minSize={`${min}rem`}
          onResize={sidebar.onResize}
          panelRef={sidebar.panelRef}
        >
          <div
            className="flex h-full min-h-0 flex-col border-sidebar-border/50 bg-sidebar data-hidden:border-r"
            data-hidden={sidebar.hidden || undefined}
          >
            <ScreenList
              collapsed={sidebar.hidden}
              focusCommits={focusCommits}
              screens={screens}
            />
            <div
              className={cn("min-h-0 flex-1", sidebar.hidden && "hidden")}
              ref={sidebar.content}
            >
              {branches}
            </div>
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
                  detailsRef={detailsRef}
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
  detailsRef,
  graph,
  panel,
}: {
  readonly detailsRef: RefObject<HTMLElement | null>;
  readonly graph: ReactNode;
  readonly panel: WorkspacePanelTabsProps;
}) {
  const details = usePanelRef();
  const { dispatch, launcherRef, settleFocus, store } = useWorkspacePanel();
  const closed = panel.shown === null;
  const expanded =
    useStore(store, (state) => state.expanded === true) && !closed;
  const toggleExpanded = () =>
    dispatch({ type: "expand", expanded: !expanded });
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
      className="relative"
      onLayoutChanged={(_, { isUserInteraction }) => {
        const height = details.current?.getSize().asPercentage;
        if (isUserInteraction && height !== undefined)
          detailsHeight.set(Math.round(height * 10) / 10);
      }}
      orientation="vertical"
    >
      <ResizablePanel id="commit-graph" minSize="15%">
        <div
          aria-hidden={expanded}
          className="isolate flex h-full flex-col"
          inert={expanded}
        >
          <div className="min-h-0 flex-1">{graph}</div>
          {closed ? (
            <div className="flex h-8 shrink-0 items-center border-border border-t bg-background px-2">
              <WorkspacePanelLauncher active={null} launch={panel.launch} />
            </div>
          ) : null}
        </div>
      </ResizablePanel>
      {closed ? null : (
        <>
          {expanded ? null : (
            <ResizableHandle
              aria-label="Resize details"
              className="z-10 after:h-2 focus-visible:ring-primary/40"
              disableDoubleClick
              onDoubleClick={toggleExpanded}
            />
          )}
          <ResizablePanel
            defaultSize={`${detailsHeight.getSnapshot()}%`}
            id="commit-details"
            minSize="18rem"
            panelRef={details}
          >
            <aside
              aria-label="Details"
              className="h-full min-h-0 outline-none data-expanded:absolute data-expanded:inset-0 data-expanded:z-20"
              data-expanded={expanded || undefined}
              ref={detailsRef}
              tabIndex={-1}
            >
              <WorkspacePanelTabs
                {...panel}
                status={
                  <Button
                    data-workspace-panel-controls
                    aria-label={expanded ? "Restore details" : "Expand details"}
                    aria-pressed={expanded}
                    onClick={toggleExpanded}
                    size="icon-xs"
                    variant="ghost"
                  >
                    {expanded ? (
                      <IconArrowsDiagonalMinimize2 aria-hidden="true" />
                    ) : (
                      <IconArrowsDiagonal aria-hidden="true" />
                    )}
                  </Button>
                }
              />
            </aside>
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  );
}

function ScreenList({
  collapsed,
  focusCommits,
  screens,
}: {
  readonly collapsed: boolean;
  readonly focusCommits: () => void;
  readonly screens: Screens;
}) {
  const changedFiles = useChangedFileCount();
  return (
    <nav
      aria-label="Screens"
      className="flex shrink-0 flex-col gap-0.5 border-sidebar-border/50 border-r border-b p-2"
    >
      <ScreenButton
        collapsed={collapsed}
        current={screens.screen === "changes"}
        Icon={IconPencil}
        label="Changes"
        name="changes"
        onSelect={screens.showChanges}
      >
        {changedFiles === 0 ? null : (
          <span className="text-meta tabular-nums">
            {changedFiles.toLocaleString()}
          </span>
        )}
      </ScreenButton>
      <ScreenButton
        collapsed={collapsed}
        current={screens.screen === "commits"}
        Icon={IconGitCommit}
        label="Commits"
        name="commits"
        onSelect={screens.showCommits}
        onShown={focusCommits}
      />
    </nav>
  );
}

function ScreenButton({
  collapsed,
  current,
  Icon,
  label,
  name,
  onSelect,
  onShown,
  children,
}: {
  readonly collapsed: boolean;
  readonly current: boolean;
  readonly Icon: TablerIcon;
  readonly label: string;
  readonly name: ScreenName;
  readonly onSelect: () => void;
  readonly onShown?: () => void;
  readonly children?: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useShortcut(name, button, () => {
    flushSync(() => button.current?.click());
    onShown?.();
  });
  return (
    <button
      aria-current={current ? "page" : undefined}
      aria-keyshortcuts={shortcutAria(name)}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-control text-left text-body text-muted-foreground outline-none hover:bg-sidebar-accent/75 hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/40 aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground",
        collapsed ? "justify-center" : "px-2.5",
      )}
      onClick={onSelect}
      ref={button}
      type="button"
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className={collapsed ? "sr-only" : "contents"}>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {children}
        <ShortcutKeys name={name} />
      </span>
    </button>
  );
}

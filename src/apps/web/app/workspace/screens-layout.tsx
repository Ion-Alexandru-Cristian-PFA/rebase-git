import {
  IconArrowsDiagonal,
  IconArrowsDiagonalMinimize2,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLayoutSidebarRightCollapse,
  IconLayoutSidebarRightExpand,
  IconPencil,
} from "@tabler/icons-react";
import {
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
  useEffectEvent,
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
import type { GraphChanges } from "#web/features/commit-graph/commit-graph.tsx";
import { type RefIntent, refIntents } from "#web/features/refs/ref-intents.ts";
import {
  openQuestion,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { TerminalSplit } from "#web/features/terminal/terminal-panel.tsx";
import type { Terminals } from "#web/features/terminal/use-terminals.ts";
import { useChangedFileCount } from "#web/features/working-changes/hooks/use-working-changes.ts";
import {
  changedFilesWanted,
  currentFileWanted,
} from "#web/features/working-changes/show-change.ts";
import {
  WorkspacePanelTabs,
  type WorkspacePanelTabsProps,
} from "#web/features/workspace-panel/components/workspace-panel-tabs.tsx";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { PanelSessionTarget } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";
import { widthLimits } from "#web/features/workspace-panel/workspace-panel-state.ts";
import { focusWasLost, focusWhenShown } from "#web/lib/focus.ts";
import { useListener } from "#web/lib/listener-bus.ts";
import { rootFontSize } from "#web/lib/root-font-size.ts";
import { useFittedPanel } from "#web/lib/use-fitted-panel.ts";
import { cn } from "#web/lib/utils.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const detailsWidth = createStoredStore("rebase:details-width:v1", (saved) =>
  typeof saved === "number" && saved >= 25 && saved <= 80 ? saved : null,
);

const graphShare = 0.35;

const { initial, min, max } = widthLimits.sidebar;
const narrowWorkspace = 65;

const branchesWidth = createStoredStore("rebase:branches-width:v1", (saved) =>
  typeof saved === "number" && saved >= min && saved <= max ? saved : initial,
);

const branchesHidden = createStoredStore(
  "rebase:branches-hidden:v2",
  (saved) => saved !== false,
);

export type BranchesPanel = ReturnType<typeof useBranchesPanel>;

export function useBranchesPanel() {
  const [hidden, setHidden] = useState(branchesHidden.getSnapshot);
  const width = useStore(branchesWidth);
  const panelRef = usePanelRef();
  const content = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const narrow = useRef(false);
  const collapse = () => {
    if (content.current?.contains(document.activeElement))
      toggleRef.current?.focus();
    panelRef.current?.collapse();
  };
  const toggle = () => {
    if (hidden) panelRef.current?.resize(`${width}rem`);
    else collapse();
    if (!narrow.current) branchesHidden.set(!hidden);
  };
  useListener(refIntents, (intent) => {
    if (!hidden || !opensNameField(intent)) return;
    toggle();
    setHidden(false);
  });
  const label = hidden ? "Show branches" : "Hide branches";
  useShortcut("branches", toggleRef, undefined, label);
  const fitWorkspace = useEffectEvent(() => {
    if (narrow.current || branchesHidden.getSnapshot()) collapse();
    else panelRef.current?.resize(`${width}rem`);
  });
  const groupRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (group === null) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      const fits = group.offsetWidth >= narrowWorkspace * rootFontSize();
      if (group.offsetWidth === 0 || narrow.current === !fits) return;
      narrow.current = !fits;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitWorkspace());
    });
    observer.observe(group);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return {
    content,
    groupRef,
    hidden,
    label,
    narrow,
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
      aria-label={sidebar.label}
      className="border-0 bg-transparent shadow-none aria-expanded:bg-transparent aria-expanded:text-muted-foreground"
      onClick={sidebar.toggle}
      ref={sidebar.toggleRef}
      size="icon-sm"
      variant="ghost"
    >
      <Icon aria-hidden="true" />
    </Button>
  );
}

function DetailsToggle({
  onToggle,
  ref,
  shown,
}: {
  readonly onToggle: () => void;
  readonly ref: RefObject<HTMLButtonElement | null>;
  readonly shown: boolean;
}) {
  const Icon = shown
    ? IconLayoutSidebarRightCollapse
    : IconLayoutSidebarRightExpand;
  return (
    <Button
      aria-expanded={shown}
      aria-keyshortcuts={shortcutAria("details")}
      aria-label={shown ? "Hide details" : "Show details"}
      className="border-0 bg-transparent shadow-none aria-expanded:bg-transparent aria-expanded:text-muted-foreground"
      onClick={onToggle}
      ref={ref}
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
  readonly topBar: (bar: {
    readonly focusScreen: () => void;
    readonly detailsToggle: ReactNode;
  }) => ReactNode;
  readonly branches: ReactNode;
  readonly focusGraph: () => void;
  readonly graph: (changes: GraphChanges) => ReactNode;
  readonly panel: WorkspacePanelTabsProps;
  readonly terminals: Terminals;
}) {
  const detailsRef = useRef<HTMLElement>(null);
  const focusCommits = () => {
    if (detailsRef.current?.dataset.expanded === undefined) focusGraph();
    else detailsRef.current.focus();
  };
  const closed = screens.screen !== "changes" && screens.tab === null;
  const detailsToggle = useRef<HTMLButtonElement>(null);
  const changesRef = useRef<HTMLDivElement>(null);
  const focusChanges = () => {
    let held = document.activeElement;
    const current = () =>
      changesRef.current?.querySelector<HTMLElement>(
        "[data-file-row][aria-current=true]",
      );
    focusWhenShown(() => {
      const section = changesRef.current?.querySelector<HTMLElement>("section");
      const stayed = [held, section].includes(document.activeElement);
      if (section == null || !(stayed || focusWasLost())) return;
      if (held !== section) section.focus();
      held = section;
      if (!current()) currentFileWanted.emit();
      if (current()?.checkVisibility() !== true) changedFilesWanted.emit();
      return current();
    });
  };
  return (
    <div className="@container/workspace flex h-full min-h-0 flex-col">
      {topBar({
        focusScreen: () =>
          screens.screen === "changes" ? focusChanges() : focusCommits(),
        detailsToggle: (
          <DetailsToggle
            onToggle={screens.toggleDetails}
            ref={detailsToggle}
            shown={!closed}
          />
        ),
      })}
      <ResizablePanelGroup
        className="min-h-0 flex-1"
        elementRef={sidebar.groupRef}
        onLayoutChanged={({ branches = 0 }, { isUserInteraction }) => {
          const group = sidebar.groupRef.current;
          if (!isUserInteraction || group === null) return;
          const width = ((branches / 100) * group.offsetWidth) / rootFontSize();
          const hidden = sidebar.panelRef.current?.isCollapsed() ?? false;
          if (!sidebar.narrow.current) branchesHidden.set(hidden);
          if (!hidden) branchesWidth.set(Math.min(max, Math.max(min, width)));
        }}
        orientation="horizontal"
      >
        <ResizablePanel
          collapsedSize={0}
          collapsible
          defaultSize={
            branchesHidden.getSnapshot()
              ? 0
              : `${branchesWidth.getSnapshot()}rem`
          }
          groupResizeBehavior="preserve-pixel-size"
          id="branches"
          maxSize={`${max}rem`}
          minSize={`${min}rem`}
          onResize={sidebar.onResize}
          panelRef={sidebar.panelRef}
        >
          <div
            className={cn("h-full bg-sidebar", sidebar.hidden && "hidden")}
            ref={sidebar.content}
          >
            {branches}
          </div>
        </ResizablePanel>
        <ResizableHandle
          aria-label="Resize branches sidebar"
          className={cn(
            "z-10 bg-sidebar-border/60 after:w-2 focus-visible:ring-primary/40",
            sidebar.hidden && "hidden",
          )}
        />
        <ResizablePanel id="screens" minSize="20rem">
          <TerminalSplit terminals={terminals}>
            <main
              aria-label="Repository workspace"
              className="relative h-full bg-repository"
            >
              <Screen
                changesRef={changesRef}
                closed={closed}
                detailsToggle={detailsToggle}
                detailsRef={detailsRef}
                focusChanges={focusChanges}
                focusGraph={focusGraph}
                graph={graph}
                panel={{ ...panel, shown: screens.tab }}
                screens={screens}
              />
            </main>
          </TerminalSplit>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

function Screen({
  changesRef,
  closed,
  detailsRef,
  detailsToggle,
  focusChanges,
  focusGraph,
  graph,
  panel,
  screens,
}: {
  readonly changesRef: RefObject<HTMLDivElement | null>;
  readonly closed: boolean;
  readonly detailsToggle: RefObject<HTMLButtonElement | null>;
  readonly detailsRef: RefObject<HTMLElement | null>;
  readonly focusChanges: () => void;
  readonly focusGraph: () => void;
  readonly graph: (changes: GraphChanges) => ReactNode;
  readonly panel: WorkspacePanelTabsProps;
  readonly screens: Screens;
}) {
  const changing = screens.screen === "changes";
  const { dispatch, settleFocus, store } = useWorkspacePanel();
  const changedFiles = useChangedFileCount();
  const { panel: details, group } = useFittedPanel(
    (width) =>
      width -
      Math.min(
        55,
        Math.max(20, graphShare * width, width - 68, Math.min(26, width - 45)),
      ),
    !closed && detailsWidth.getSnapshot() === null,
  );
  const expanded =
    useStore(store, (state) => state.expanded === true) &&
    !closed &&
    !(changing && changedFiles === 0);
  const toggleExpanded = () =>
    dispatch({ type: "expand", expanded: !expanded });
  const toggle = () => {
    const leaving = [detailsRef, changesRef].some(({ current }) =>
      current?.contains(document.activeElement),
    );
    flushSync(screens.toggleDetails);
    if (leaving) focusGraph();
  };
  useShortcut(
    "details",
    group,
    toggle,
    closed ? "Show details" : "Hide details",
  );
  const showCommits = () => {
    const question = document.querySelector<HTMLElement>(
      `${openQuestion} button:not(:disabled)`,
    );
    if (
      question !== null &&
      document.activeElement?.closest("[role=grid]") != null
    )
      return question.focus();
    flushSync(() => {
      screens.showCommits();
      if (expanded) dispatch({ type: "expand", expanded: false });
    });
    focusGraph();
  };
  useShortcut("commits", group, showCommits);
  const expandable = useRef<HTMLDivElement>(null);
  useShortcut(
    "expand",
    expandable,
    toggleExpanded,
    expanded ? "Show commit graph" : "Expand details",
  );
  useShortcut("changes", group, () => {
    flushSync(screens.showChanges);
    focusChanges();
  });
  const wasClosed = useRef(closed);
  useLayoutEffect(() => {
    if (
      closed &&
      !wasClosed.current &&
      document.activeElement === document.body
    )
      detailsToggle.current?.focus();
    wasClosed.current = closed;
  }, [closed, detailsToggle]);
  useLayoutEffect(() => {
    if (closed) settleFocus();
  });
  const changesRow = useRef<HTMLButtonElement>(null);
  return (
    <ResizablePanelGroup
      className="relative"
      elementRef={group}
      onLayoutChanged={(_, { isUserInteraction }) => {
        const size = details.current?.getSize().asPercentage;
        if (isUserInteraction && size !== undefined)
          detailsWidth.set(Math.round(size * 10) / 10);
      }}
      orientation="horizontal"
    >
      <ResizablePanel id="commit-graph" minSize="18rem">
        <div
          aria-hidden={expanded}
          className="isolate flex h-full flex-col"
          inert={expanded}
        >
          <div className="min-h-0 flex-1">
            {graph({
              elsewhere: changing || panel.shown === "stash",
              row: (onKeyDown, scopeButton) => (
                <ChangesRow
                  aside={scopeButton}
                  current={changing}
                  onKeyDown={onKeyDown}
                  onSelect={screens.showChanges}
                  ref={changesRow}
                />
              ),
              onLeave: showCommits,
              onEnter: () => {
                flushSync(screens.showChanges);
                changesRow.current?.focus();
              },
            })}
          </div>
        </div>
      </ResizablePanel>
      {closed ? null : (
        <>
          {expanded ? null : (
            <ResizableHandle
              aria-label="Resize details"
              className="z-10 after:w-2 focus-visible:ring-primary/40"
              disableDoubleClick
              onDoubleClick={toggleExpanded}
            />
          )}
          <ResizablePanel
            className={cn(expanded && "absolute! inset-0 z-20")}
            defaultSize={`${detailsWidth.getSnapshot() ?? 100 - graphShare * 100}%`}
            id="commit-details"
            minSize="24rem"
            panelRef={details}
          >
            <div className="relative h-full" ref={expandable}>
              <Selected shown={!changing}>
                {panel.shown === null ? null : (
                  <aside
                    aria-label="Details"
                    className="h-full min-h-0 outline-none"
                    data-expanded={expanded || undefined}
                    ref={detailsRef}
                    tabIndex={-1}
                  >
                    <WorkspacePanelTabs
                      {...panel}
                      status={
                        <Button
                          data-workspace-panel-controls
                          aria-label={
                            expanded ? "Show commit graph" : "Expand details"
                          }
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
                )}
              </Selected>
              <Selected ref={changesRef} shown={changing}>
                <Changes />
              </Selected>
            </div>
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  );
}

function Selected({
  ref,
  shown,
  children,
}: {
  readonly ref?: RefObject<HTMLDivElement | null>;
  readonly shown: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn("absolute inset-0 min-w-0", !shown && "invisible")}
      inert={!shown}
      ref={ref}
    >
      {children}
    </div>
  );
}

function Changes() {
  const { session, state } = useWorkspacePanel();
  return state.tabs.includes("changes") ? (
    <PanelSessionTarget session={session} tab="changes">
      {undefined}
    </PanelSessionTarget>
  ) : null;
}

function ChangesRow({
  aside,
  current,
  onKeyDown,
  onSelect,
  ref,
}: {
  readonly aside: ReactNode;
  readonly current: boolean;
  readonly onKeyDown: KeyboardEventHandler;
  readonly onSelect: () => void;
  readonly ref: RefObject<HTMLButtonElement | null>;
}) {
  const count = useChangedFileCount();
  return (
    <div className="relative mr-2.5 shrink-0">
      <button
        aria-current={current ? "true" : undefined}
        aria-keyshortcuts={shortcutAria("changes")}
        className="flex h-8 w-full items-center gap-2 pr-1.5 pl-2.5 text-left text-body outline-none hover:bg-hover focus-ring aria-[current=true]:bg-(--selected) aria-[current=true]:[--muted-foreground:var(--popover-selected-muted)] aria-[current=true]:focus:bg-(--selected-focused)"
        onClick={onSelect}
        onKeyDown={onKeyDown}
        ref={ref}
        type="button"
      >
        <IconPencil
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="font-medium">Changes</span>
        {current || count === 0 ? null : (
          <span className="text-muted-foreground tabular-nums">
            {count.toLocaleString()}
          </span>
        )}
      </button>
      <div className="absolute inset-y-0 right-1 flex items-center">
        {aside}
      </div>
    </div>
  );
}

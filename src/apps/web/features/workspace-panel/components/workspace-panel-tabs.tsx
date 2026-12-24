import { IconX } from "@tabler/icons-react";
import { type ReactNode, useLayoutEffect, useState } from "react";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import {
  HorizontalScrollButton,
  horizontalScrollViewport,
  useHorizontalScroll,
} from "#web/components/ui/horizontal-scroll.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "#web/components/ui/tabs.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { ShortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import {
  type PanelLaunch,
  WorkspacePanelLauncher,
} from "#web/features/workspace-panel/components/workspace-panel-launcher.tsx";
import {
  launchablePanels,
  type WorkspacePanelKind,
  workspacePanelDefinitions,
} from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import type {
  WorkspacePanelState,
  WorkspacePanelTab,
} from "#web/features/workspace-panel/workspace-panel-model.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { PanelSessionTarget } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";
import {
  commitTabs,
  tabKind,
} from "#web/features/workspace-panel/workspace-panel-state.ts";
import { focusWasLost } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

export interface WorkspacePanelTabsProps {
  readonly status?: ReactNode;
  readonly contents?: Partial<Record<WorkspacePanelKind, ReactNode>>;
  readonly uncommitted?: boolean;
  readonly lockedTab?: WorkspacePanelTab | undefined;
  readonly shown?: WorkspacePanelTab | null;
  readonly launch?: PanelLaunch;
}

export function WorkspacePanelTabs({
  status,
  contents,
  uncommitted,
  lockedTab,
  shown,
  launch,
}: WorkspacePanelTabsProps) {
  const panel = useWorkspacePanel();
  const newUi = useNewUi();
  const active = shown === undefined ? panel.state.active : shown;
  const tabs = newUi ? commitTabs(panel.state) : panel.state.tabs;
  const { tabListRef, settleFocus } = panel;
  const { viewport, content, edges, measure, scroll } = useHorizontalScroll();
  const labels = tabLabels(panel.state);
  const [closing, setClosing] = useState<WorkspacePanelTab>();
  const unsaved = (tab: WorkspacePanelTab) =>
    workspacePanelDefinitions[tabKind(tab)].unsaved?.(
      panel.state.inputs?.[tab],
    );
  const question =
    closing !== undefined && closing === active ? unsaved(closing) : undefined;
  const close = (tab: WorkspacePanelTab) => {
    const asks = unsaved(tab) !== undefined && tab !== lockedTab;
    setClosing(asks ? tab : undefined);
    panel.dispatch({ type: asks ? "select" : "close", tab });
  };
  const actionsFor = (tab: WorkspacePanelTab): readonly Action[] => {
    const others = tabs.filter(
      (other) =>
        other !== tab && other !== lockedTab && unsaved(other) === undefined,
    );
    return [
      {
        id: "close",
        label: "Close",
        keys: ["Delete"],
        enabled: tab !== lockedTab,
        run: () => close(tab),
      },
      {
        id: "closeOthers",
        label: "Close others",
        enabled: others.length > 0,
        run: () => {
          panel.dispatch({ type: "select", tab });
          for (const other of others)
            panel.dispatch({ type: "close", tab: other });
        },
      },
    ];
  };
  useLayoutEffect(() => {
    if (active === null) return;
    const tab = tabListRef.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focusWasLost()) tab?.focus();
  }, [active, tabListRef]);
  useLayoutEffect(settleFocus);

  return (
    <Tabs
      data-workspace-panel-tabs
      value={active}
      onValueChange={(tab) => {
        if (typeof tab === "string") panel.dispatch({ type: "select", tab });
      }}
      className="flex h-full min-h-0 flex-col bg-background text-foreground"
    >
      <div
        className={cn(
          "flex shrink-0 items-center gap-1 border-border border-b pl-2",
          newUi ? "h-8 pr-2" : "h-12 pr-26",
        )}
      >
        <div className="relative h-full min-w-0">
          <section
            ref={viewport}
            aria-label="Side panel tab bar"
            className={`${horizontalScrollViewport} scroll-px-5`}
            onScroll={measure}
            tabIndex={-1}
          >
            <div ref={content} className="flex h-full w-max items-center gap-1">
              {tabs.length > 0 ? (
                <TabsList
                  ref={tabListRef}
                  aria-label="Side panel tabs"
                  activateOnFocus
                  className="shrink-0 gap-1"
                >
                  {tabs.map((tab) => (
                    <PanelTab
                      key={tab}
                      tab={tab}
                      active={tab === active}
                      locked={tab === lockedTab}
                      label={labels.get(tab) ?? tab}
                      close={() => close(tab)}
                      actions={() => actionsFor(tab)}
                    />
                  ))}
                </TabsList>
              ) : null}
            </div>
          </section>
          {edges.left ? (
            <HorizontalScrollButton
              direction={-1}
              label="Scroll tabs left"
              background="bg-background"
              onScroll={scroll}
            />
          ) : null}
          {edges.right ? (
            <HorizontalScrollButton
              direction={1}
              label="Scroll tabs right"
              background="bg-background"
              onScroll={scroll}
            />
          ) : null}
        </div>
        {tabs.length > 0 ? (
          <WorkspacePanelLauncher active={active} launch={launch} />
        ) : null}
        <div className="ml-auto max-w-1/2 shrink-0 empty:hidden">{status}</div>
      </div>
      {question === undefined ? null : (
        <Confirmation
          title={question}
          action="Discard"
          onCancel={() => setClosing(undefined)}
          onConfirm={() => {
            setClosing(undefined);
            if (closing !== undefined)
              panel.dispatch({ type: "close", tab: closing });
          }}
          className="shrink-0 border-border border-b px-3 py-2"
        />
      )}
      {tabs.map((tab) => {
        return (
          <TabsContent
            key={tab}
            value={tab}
            keepMounted
            className="min-h-0 flex-1 overflow-hidden data-[hidden]:hidden"
          >
            <PanelSessionTarget session={panel.session} tab={tab}>
              {contents?.[tabKind(tab)]}
            </PanelSessionTarget>
          </TabsContent>
        );
      })}
      {active === null ? (
        <WorkspacePanelEmptyState uncommitted={uncommitted} />
      ) : null}
    </Tabs>
  );
}

function PanelTab({
  tab,
  label,
  active,
  locked,
  close,
  actions,
}: {
  readonly tab: WorkspacePanelTab;
  readonly active: boolean;
  readonly label: string;
  readonly locked: boolean;
  readonly close: () => void;
  readonly actions: () => readonly Action[];
}) {
  const feature = workspacePanelDefinitions[tabKind(tab)];
  return (
    <ContextMenu>
      <ContextMenuTrigger
        className={cn(
          "group/tab flex h-6 max-w-64 shrink-0 items-center rounded-control pr-1 text-meta",
          active
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
        onMouseDown={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
        onAuxClick={(event) => {
          if (event.button === 1 && !locked) close();
        }}
      >
        <TabsTrigger
          value={tab}
          aria-label={label}
          className="h-full min-w-0 gap-1.5 rounded-control pr-1 pl-2 text-inherit focus-visible:ring-0"
          onKeyDown={(event) => {
            if (event.key === "Delete" && !locked) {
              event.preventDefault();
              close();
            }
          }}
        >
          <feature.icon aria-hidden="true" className="size-3 shrink-0" />
          <TabName name={label} />
        </TabsTrigger>
        <Button
          aria-label={`Close ${label} tab`}
          disabled={locked}
          size="icon-xs"
          tabIndex={-1}
          variant="ghost"
          className={cn(
            "size-4 shrink-0 text-inherit hover:bg-muted sm:size-4 [@media(hover:none)]:opacity-100",
            !active && "opacity-0 group-hover/tab:opacity-100",
          )}
          onClick={close}
        >
          <IconX aria-hidden="true" className="size-3" />
        </Button>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <ActionMenuItems actions={actions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function TabName({ name }: { readonly name: string }) {
  const arrow = name.indexOf("→");
  const end = arrow < 0 ? name.lastIndexOf(".") : arrow;
  const part = "overflow-hidden text-ellipsis whitespace-pre";
  return end < 0 ? (
    <span className="truncate">{name}</span>
  ) : (
    <span
      className={cn(
        "grid min-w-0",
        arrow < 0
          ? "grid-cols-[minmax(0,max-content)_max-content]"
          : "grid-cols-[repeat(2,minmax(0,max-content))]",
      )}
    >
      <span className={part}>{name.slice(0, end)}</span>
      <span className={part}>{name.slice(end)}</span>
    </span>
  );
}

function WorkspacePanelEmptyState({
  uncommitted,
}: {
  readonly uncommitted?: boolean | undefined;
}) {
  const { emptyStateRef, dispatch } = useWorkspacePanel();
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-8">
      <div className="my-auto w-full max-w-100 self-center">
        <h2
          ref={emptyStateRef}
          tabIndex={-1}
          className="mb-4 text-center text-control font-medium outline-none"
        >
          Open a tab
        </h2>
        <div className="grid grid-cols-2 gap-2">
          {launchablePanels.map(({ kind, definition }) => (
            <Button
              key={kind}
              variant="ghost"
              className="h-auto min-h-20 min-w-0 flex-col items-start justify-center gap-2.5 whitespace-normal border-border bg-card px-3 py-3 text-left hover:border-foreground/20 sm:h-auto"
              onClick={() => dispatch({ type: "open", kind })}
            >
              <span className="flex items-center gap-2 text-meta font-normal">
                <definition.icon aria-hidden="true" className="size-3.5" />
                {definition.label}
                {uncommitted && kind === "changes" ? (
                  <span
                    role="img"
                    aria-label="uncommitted changes"
                    className="size-2 rounded-full bg-primary"
                  />
                ) : null}
                {kind === "changes" ? <ShortcutKeys name="changes" /> : null}
              </span>
              <span className="text-badge font-normal text-muted-foreground">
                {definition.description}
              </span>
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

function tabLabels(state: WorkspacePanelState) {
  const tabs = state.tabs.map((tab) => {
    const { instance, label } = workspacePanelDefinitions[tabKind(tab)];
    return { tab, names: instance?.(state.inputs?.[tab])?.names ?? [label] };
  });
  return new Map(
    tabs.map(({ tab, names }) => [
      tab,
      names.find(
        (name) =>
          !tabs.some(
            (other) => other.tab !== tab && other.names.includes(name),
          ),
      ) ?? names[0],
    ]),
  );
}

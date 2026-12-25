import { IconX } from "@tabler/icons-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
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
import {
  CommitActionsMenu,
  type CommitMenu,
} from "#web/features/workspace-panel/components/commit-actions-menu.tsx";
import {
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
  readonly lockedTab?: WorkspacePanelTab | undefined;
  readonly shown: WorkspacePanelTab;
  readonly commitMenu?: CommitMenu;
}

export function WorkspacePanelTabs({
  status,
  contents,
  lockedTab,
  shown: active,
  commitMenu,
}: WorkspacePanelTabsProps) {
  const panel = useWorkspacePanel();
  const tabs = commitTabs(panel.state);
  const lone =
    tabs.length === 1 && ["commit", "stash", "rebase"].includes(tabs[0] ?? "");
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
  useLayoutEffect(settleFocus);

  return (
    <Tabs
      data-lone-tab={lone || undefined}
      data-workspace-panel-tabs
      value={active}
      onValueChange={(tab) => {
        if (typeof tab === "string") panel.dispatch({ type: "select", tab });
      }}
      className={cn(
        "relative flex h-full min-h-0 flex-col bg-background text-foreground",
        lone &&
          "-outline-offset-1 has-[[role=tab]:focus-visible]:outline has-[[role=tab]:focus-visible]:outline-ring",
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center gap-1",
          lone
            ? "absolute top-0 right-4.5 z-10 h-10"
            : "h-10 border-border border-b pr-4.5 pl-2",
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
                      lone={lone}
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
        <span className="flex-1" />
        {commitMenu !== undefined && active === "commit" ? (
          <CommitActionsMenu menu={commitMenu} />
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
    </Tabs>
  );
}

function PanelTab({
  tab,
  label,
  active,
  lone,
  locked,
  close,
  actions,
}: {
  readonly tab: WorkspacePanelTab;
  readonly active: boolean;
  readonly lone: boolean;
  readonly label: string;
  readonly locked: boolean;
  readonly close: () => void;
  readonly actions: () => readonly Action[];
}) {
  const feature = workspacePanelDefinitions[tabKind(tab)];
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!active) return;
    trigger.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focusWasLost()) trigger.current?.focus();
  }, [active]);
  return (
    <ContextMenu>
      <ContextMenuTrigger
        className={cn(
          "group/tab flex h-6 max-w-64 shrink-0 items-center rounded-control text-meta",
          lone
            ? "sr-only"
            : active
              ? "bg-accent pr-1 text-foreground"
              : "pr-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
        onMouseDown={(event) => {
          if (event.button === 1) event.preventDefault();
        }}
        onAuxClick={(event) => {
          if (event.button === 1 && !locked) close();
        }}
      >
        <TabsTrigger
          ref={trigger}
          value={tab}
          aria-label={label}
          className={cn(
            "h-full min-w-0 gap-1.5 rounded-control pr-1 pl-2 text-inherit focus-visible:ring-0",
          )}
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
        {lone ? null : (
          <Button
            aria-label={`Close ${label} tab`}
            disabled={locked}
            size="icon-xs"
            tabIndex={-1}
            variant="ghost"
            className={cn(
              "shrink-0 text-inherit",
              "size-4 hover:bg-muted sm:size-4 [@media(hover:none)]:w-4",
              !active &&
                "w-0 overflow-hidden group-hover/tab:w-4 group-has-[:focus-visible]/tab:w-4 sm:w-0",
            )}
            onClick={close}
          >
            <IconX aria-hidden="true" className="size-3" />
          </Button>
        )}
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

import {
  IconLayoutSidebarRightCollapse,
  IconLayoutSidebarRightExpand,
  IconPlus,
  IconTerminal,
  IconX,
} from "@tabler/icons-react";
import {
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePanelRef } from "react-resizable-panels";
import { Button } from "#web/components/ui/button.tsx";
import { lazyScreen } from "#web/components/ui/lazy-content.tsx";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "#web/components/ui/tabs.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import {
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import type { Terminals } from "#web/features/terminal/use-terminals.ts";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";
import { distinctLabels } from "#web/lib/distinct-labels.ts";
import { useRefocus } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

const TerminalView = lazyScreen(() =>
  import("#web/features/terminal/terminal-view.tsx").then((module) => ({
    default: module.TerminalView,
  })),
);

export function TerminalSplit({
  terminals,
  children,
}: {
  readonly terminals: Terminals;
  readonly children: ReactNode;
}) {
  const panelRef = usePanelRef();
  const { open, size } = terminals;
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) return;
    if (open && panel.isCollapsed()) panel.resize(`${size}%`);
    if (!open && !panel.isCollapsed()) panel.collapse();
  }, [open, size, panelRef]);
  return (
    <ResizablePanelGroup
      orientation="vertical"
      onLayoutChanged={(layout, { isUserInteraction }) => {
        const terminal = layout.terminal;
        if (!isUserInteraction || terminal === undefined) return;
        if (terminal === 0) terminals.hide();
        else terminals.resize(terminal);
      }}
    >
      <ResizablePanel id="graph" minSize="20%">
        {children}
      </ResizablePanel>
      <ResizableHandle
        aria-label="Resize terminal"
        data-terminal-pane
        className={cn(
          "z-10 focus-visible:ring-primary/40",
          open ? undefined : "hidden",
        )}
      />
      <ResizablePanel
        id="terminal"
        data-terminal-pane
        inert={!open}
        panelRef={panelRef}
        collapsible
        collapsedSize={0}
        minSize="6rem"
        defaultSize={open ? `${size}%` : 0}
      >
        {opened && terminals.terminals.length > 0 ? (
          <Suspense fallback={null}>
            <TerminalPane key={terminals.worktreePath} terminals={terminals} />
          </Suspense>
        ) : null}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function TerminalPane({ terminals }: { readonly terminals: Terminals }) {
  const { active, busy, focusing, open } = terminals;
  const count = terminals.terminals.length;
  useRefocus(count, (previous) => {
    if (open && count < previous && active !== undefined)
      terminals.select(active);
  });
  return (
    <Tabs
      orientation="vertical"
      value={active}
      onValueChange={(id) => {
        if (typeof id === "string") terminals.select(id);
      }}
      className="group/terminal relative h-full flex-row bg-repository [anchor-name:--terminal]"
    >
      {busy === undefined ? null : (
        <ConfirmNotice
          key={busy.command}
          action="Close terminal"
          onCancel={terminals.keep}
          onConfirm={() => void terminals.close(busy.id, busy.command)}
          title={`${busy.command} is still running. Close anyway?`}
        />
      )}
      <section aria-label="Terminal" className="relative min-w-0 flex-1">
        {terminals.terminals.map(({ id }) => (
          <TabsContent
            key={id}
            value={id}
            keepMounted
            className="absolute inset-0 py-1.5 pl-3 data-[hidden]:hidden"
          >
            <TerminalView
              id={id}
              visible={open && id === active}
              focusing={id === focusing}
              onFocused={terminals.focused}
            />
          </TabsContent>
        ))}
      </section>
      {count === 1 ? (
        <SingleTerminalActions terminals={terminals} />
      ) : (
        <TerminalList terminals={terminals} />
      )}
    </Tabs>
  );
}

function SingleTerminalActions({
  terminals,
}: {
  readonly terminals: Terminals;
}) {
  return (
    <div className="absolute top-1 right-2 z-10 flex gap-0.5 rounded-control bg-repository opacity-0 group-hover/terminal:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
      <NewTerminalButton terminals={terminals} />
      {terminals.terminals.map(({ id, number }) => (
        <Button
          key={id}
          aria-label={`Close Terminal ${number}`}
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          onClick={() => void terminals.close(id)}
        >
          <IconX aria-hidden="true" />
        </Button>
      ))}
    </div>
  );
}

function NewTerminalButton({ terminals }: { readonly terminals: Terminals }) {
  return (
    <Button
      aria-keyshortcuts={shortcutAria("newTerminal")}
      aria-label="New terminal"
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground"
      disabled={!terminals.canCreate}
      onClick={terminals.create}
    >
      <IconPlus aria-hidden="true" />
    </Button>
  );
}

function TerminalList({ terminals }: { readonly terminals: Terminals }) {
  const { collapsed } = terminals;
  const labels = distinctLabels(
    terminals.terminals.flatMap(({ folder }) =>
      folder === undefined
        ? []
        : [{ name: worktreeName(folder), path: folder }],
    ),
  );
  return (
    <div
      className={cn(
        "flex flex-none flex-col gap-0.5 border-border border-l p-1.5",
        collapsed ? "w-10 items-center" : "w-45",
      )}
    >
      <div className="flex justify-end">
        <Button
          aria-label={
            collapsed ? "Expand terminal list" : "Collapse terminal list"
          }
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          onClick={() => terminals.collapse(!collapsed)}
        >
          {collapsed ? (
            <IconLayoutSidebarRightExpand aria-hidden="true" />
          ) : (
            <IconLayoutSidebarRightCollapse aria-hidden="true" />
          )}
        </Button>
      </div>
      <TabsList
        aria-label="Terminals"
        className="flex-col items-stretch gap-0.5"
      >
        {terminals.terminals.map(({ id, number, folder = "" }) => (
          <TerminalTab
            key={id}
            id={id}
            folder={labels.get(folder)}
            number={number}
            collapsed={collapsed}
            onSelect={() => terminals.select(id)}
            onClose={() => void terminals.close(id)}
          />
        ))}
      </TabsList>
      {collapsed ? (
        <NewTerminalButton terminals={terminals} />
      ) : (
        <Button
          aria-keyshortcuts={shortcutAria("newTerminal")}
          variant="ghost"
          size="sm"
          className="justify-start gap-2 px-2 font-normal text-muted-foreground"
          disabled={!terminals.canCreate}
          onClick={terminals.create}
        >
          <IconPlus aria-hidden="true" className="size-3.5" />
          New terminal
        </Button>
      )}
    </div>
  );
}

function TerminalTab({
  id,
  folder,
  number,
  collapsed,
  onSelect,
  onClose,
}: {
  readonly id: string;
  readonly folder: string | undefined;
  readonly number: number;
  readonly collapsed: boolean;
  readonly onSelect: () => void;
  readonly onClose: () => void;
}) {
  const label =
    folder === undefined
      ? `Terminal ${number}`
      : `Terminal ${number} ${folder}`;
  if (collapsed)
    return (
      <TabsTrigger
        value={id}
        aria-label={label}
        onClick={onSelect}
        className="size-7 rounded-control font-mono hover:bg-accent/60 hover:text-foreground data-active:bg-accent"
      >
        {number}
      </TabsTrigger>
    );
  return (
    <div className="group/tab relative flex">
      <TabsTrigger
        value={id}
        aria-label={label}
        onClick={onSelect}
        className="h-7 min-w-0 flex-1 justify-start rounded-control pr-7 pl-2 text-body hover:bg-accent/60 hover:text-foreground data-active:bg-accent"
      >
        <IconTerminal aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">
          {folder === undefined ? label : `${number} ${folder}`}
        </span>
      </TabsTrigger>
      <Button
        aria-label={`Close ${label}`}
        variant="ghost"
        size="icon-xs"
        className="absolute top-1.5 right-1.5 size-4 text-muted-foreground opacity-0 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100 sm:size-4"
        onClick={onClose}
      >
        <IconX aria-hidden="true" className="size-3" />
      </Button>
    </div>
  );
}

export function TerminalToggle({
  terminals,
}: {
  readonly terminals: Terminals;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const focusedBefore = useRef<HTMLElement>(null);
  const { toggle, open, opening, active, canCreate } = terminals;
  const wasOpen = useRef(open);
  useEffect(() => {
    const remember = ({ target, relatedTarget }: FocusEvent) => {
      if (inTerminal(target) && !inTerminal(relatedTarget))
        focusedBefore.current =
          relatedTarget instanceof HTMLElement ? relatedTarget : null;
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, []);
  useLayoutEffect(() => {
    if (wasOpen.current && !open) {
      const focused = document.activeElement;
      if (focused === document.body || inTerminal(focused)) {
        focusedBefore.current?.focus();
        if (document.activeElement !== focusedBefore.current)
          button.current?.focus();
      }
    }
    wasOpen.current = open;
  }, [open]);
  const label = open ? "Hide terminal" : "Show terminal";
  useShortcut("terminal", button, undefined, label);
  useShortcut("newTerminal", button, terminals.create);
  return (
    <Button
      ref={button}
      aria-keyshortcuts={shortcutAria("terminal")}
      aria-label={label}
      aria-expanded={open}
      variant="ghost"
      size="icon-sm"
      className="border-0 shadow-none data-disabled:opacity-40"
      disabled={opening || (!open && active === undefined && !canCreate)}
      focusableWhenDisabled
      onClick={toggle}
    >
      <IconTerminal aria-hidden="true" />
    </Button>
  );
}

function inTerminal(target: EventTarget | null) {
  return (
    target instanceof Element && target.closest("[data-terminal-pane]") !== null
  );
}

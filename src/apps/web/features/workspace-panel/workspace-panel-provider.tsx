import {
  createContext,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";
import type {
  WorkspacePanelAction,
  WorkspacePanelStore,
} from "#web/features/workspace-panel/workspace-panel-model.ts";
import {
  usePanelSession,
  type WorkspacePanelScope,
} from "#web/features/workspace-panel/workspace-panel-sessions.tsx";
import { useStore } from "#web/platform/store/use-store.ts";

function usePanelController(scope: WorkspacePanelScope) {
  const session = usePanelSession(scope);
  const store = session.store;
  const [menu, setMenu] = useState<{
    store: WorkspacePanelStore;
    open: boolean;
  }>();
  const menuOpen = menu?.store === store && menu.open;
  const setMenuOpen = (open: boolean) => setMenu({ store, open });
  const menuRef = useRef<HTMLButtonElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const focusPending = useRef(false);
  const focusPanel = () => {
    focusPending.current = false;
    const tab = tabListRef.current?.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    tab?.focus();
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const dispatch = (action: WorkspacePanelAction) => {
    const before = store.getSnapshot();
    store.dispatch(action);
    if (action.type === "visibility" && !action.open)
      focusPending.current = false;
    if (!focusesPanel(action)) return;
    if (store.getSnapshot() === before && !menuOpen) focusPanel();
    else focusPending.current = true;
  };
  const settleFocus = () => {
    if (focusPending.current && !menuOpen) focusPanel();
  };
  return {
    session,
    store,
    dispatch,
    settleFocus,
    menuOpen,
    setMenuOpen,
    menuRef,
    tabListRef,
  };
}

function focusesPanel(action: WorkspacePanelAction) {
  if (action.type === "open") return action.focus !== false;
  if (action.type === "visibility") return action.open;
  return action.type !== "expand" && action.type !== "input";
}

const WorkspacePanelContext = createContext<
  ReturnType<typeof usePanelController> | undefined
>(undefined);

export function WorkspacePanelProvider({
  children,
  scope,
}: {
  readonly children: ReactNode;
  readonly scope: WorkspacePanelScope;
}) {
  const controller = usePanelController(scope);
  return (
    <WorkspacePanelContext.Provider value={controller}>
      {children}
    </WorkspacePanelContext.Provider>
  );
}

export function useWorkspacePanel() {
  const controller = useContext(WorkspacePanelContext);
  if (controller === undefined)
    throw new Error("WorkspacePanel requires its Provider.");
  return { ...controller, state: useStore(controller.store) };
}

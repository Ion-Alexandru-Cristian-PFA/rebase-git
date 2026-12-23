import { useRef, useState } from "react";
import { commitInputOid } from "#web/features/commit-inspection/commit-input.ts";
import type {
  WorkspacePanelState,
  WorkspacePanelTab,
} from "#web/features/workspace-panel/workspace-panel-model.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { commitTabs } from "#web/features/workspace-panel/workspace-panel-state.ts";

export type Screens = ReturnType<typeof useScreens>;

export function useScreens() {
  const { state, dispatch, store } = useWorkspacePanel();
  const selection = useRef<string | undefined>(undefined);
  const followed = useRef<string | undefined>(undefined);
  const [lastTab, setLastTab] = useState<WorkspacePanelTab | null>(null);
  const changes = showsChanges(state);
  const active = state.open && !changes ? state.active : null;
  if (active !== null && active !== lastTab) setLastTab(active);
  const tabs = commitTabs(state);
  const tab =
    active ??
    (lastTab !== null && tabs.includes(lastTab)
      ? lastTab
      : (tabs.at(-1) ?? null));

  const openCommit = (oid: string) =>
    store.dispatch({
      type: "open",
      kind: "commit",
      ...(commitInputOid(store.getSnapshot().inputs?.commit) === oid
        ? {}
        : { input: oid }),
    });

  return {
    screen: changes ? ("changes" as const) : ("commits" as const),
    tab: changes || state.open ? tab : null,
    showChanges: () => dispatch({ type: "open", kind: "changes" }),
    showCommits: () => {
      if (!showsChanges(store.getSnapshot())) return;
      if (tab !== null && tab !== "commit")
        store.dispatch({ type: "select", tab });
      else if (selection.current !== undefined) openCommit(selection.current);
      else store.dispatch({ type: "visibility", open: false });
    },
    keepTab: (oid: string) => {
      followed.current = oid;
    },
    select: (oid: string | undefined) => {
      if (oid === undefined) return;
      const snapshot = store.getSnapshot();
      const first = selection.current === undefined;
      const following = followed.current === oid;
      selection.current = oid;
      followed.current = undefined;
      const elsewhere =
        showsChanges(snapshot) ||
        following ||
        (first && snapshot.open && snapshot.active !== null);
      if (!elsewhere || snapshot.active === "commit") openCommit(oid);
      else if (snapshot.tabs.includes("commit"))
        store.dispatch({ type: "input", kind: "commit", input: oid });
    },
  };
}

function showsChanges(state: WorkspacePanelState) {
  return state.open && state.active === "changes";
}

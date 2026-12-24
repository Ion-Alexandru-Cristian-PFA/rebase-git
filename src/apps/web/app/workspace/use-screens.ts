import { useEffect, useEffectEvent, useRef } from "react";
import { commitInputOid } from "#web/features/commit-inspection/commit-input.ts";
import { usesNewUi } from "#web/features/new-ui/new-ui.tsx";
import type {
  WorkspacePanelState,
  WorkspacePanelTab,
} from "#web/features/workspace-panel/workspace-panel-model.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import type { WorktreePanel } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";
import { commitTabs } from "#web/features/workspace-panel/workspace-panel-state.ts";
import { useWorktreeState } from "#web/platform/query/repository-scope.tsx";

export type Screens = ReturnType<typeof useScreens>;

export function useScreens() {
  const { state, dispatch, store } = useWorkspacePanel();
  const selection = useRef<string | undefined>(undefined);
  const followed = useRef<string | undefined>(undefined);
  const [lastTab, setLastTab] = useWorktreeState<WorkspacePanelTab>();
  const changes = showsChanges(state);
  const showSelection = useEffectEvent((shown: typeof store) => {
    const { tabs, inputs } = shown.getSnapshot();
    if (
      usesNewUi() &&
      selection.current !== undefined &&
      tabs.includes("commit") &&
      commitInputOid(inputs?.commit) !== selection.current
    )
      shown.dispatch({
        type: "input",
        kind: "commit",
        input: selection.current,
      });
  });
  useEffect(() => {
    showSelection(store);
  }, [store]);
  const active = state.open && !changes ? state.active : null;
  if (active !== null && active !== lastTab) setLastTab(active);
  const tabs = commitTabs(state);
  const tab =
    active ??
    (lastTab !== undefined && tabs.includes(lastTab)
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
    screen: screenOf(state),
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

export type ScreenName = "changes" | "commits";

export function screenOf(state: WorkspacePanelState): ScreenName {
  return showsChanges(state) ? "changes" : "commits";
}

export function showScreen(
  { state, dispatch }: WorktreePanel,
  screen: ScreenName,
) {
  const tab = commitTabs(state).at(-1);
  if (screen === "changes")
    dispatch({ type: "open", kind: "changes", focus: false });
  else if (tab === undefined) dispatch({ type: "visibility", open: false });
  else dispatch({ type: "select", tab });
}

function showsChanges(state: WorkspacePanelState) {
  return state.open && state.active === "changes";
}

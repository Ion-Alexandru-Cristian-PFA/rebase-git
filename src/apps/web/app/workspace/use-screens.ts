import { useEffect, useRef } from "react";
import { commitInputOid } from "#web/features/commit-inspection/commit-input.ts";
import { usesNewUi } from "#web/features/new-ui/new-ui.tsx";
import { isUnborn } from "#web/features/refs/repository-refs.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import type {
  WorkspacePanelState,
  WorkspacePanelTab,
} from "#web/features/workspace-panel/workspace-panel-model.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import {
  commitTabs,
  screenOf,
  showsDetails,
} from "#web/features/workspace-panel/workspace-panel-state.ts";
import { detailsHidden } from "#web/features/workspace-panel/workspace-panel-store.ts";
import { useWorktreeState } from "#web/platform/query/repository-scope.tsx";
import { useStore } from "#web/platform/store/use-store.ts";

export type Screens = ReturnType<typeof useScreens>;

export function useScreens(history: RepositoryHistory | undefined) {
  const { state, dispatch, store } = useWorkspacePanel();
  const selection = useRef<string | undefined>(undefined);
  const selectedIn = useRef<typeof store>(undefined);
  const followed = useRef<string | undefined>(undefined);
  const hidChanges = useRef(false);
  const [lastTab, setLastTab] = useWorktreeState<WorkspacePanelTab>();
  const changes = screenOf(state) === "changes";
  useEffect(() => {
    let before = store.getSnapshot();
    return store.subscribe(() => {
      const now = store.getSnapshot();
      const closed = hasDetails(before) && !hasDetails(now);
      const shown = !showsDetails(before) && showsDetails(now);
      if ((closed || shown) && usesNewUi()) detailsHidden.set(closed);
      before = now;
    });
  }, [store]);
  useEffect(() => {
    if (history === undefined) return;
    const hideDetails = () => {
      if (history.getSnapshot().synchronization !== "paused") return;
      const hidden = detailsHidden.getSnapshot();
      selection.current = undefined;
      store.dispatch({ type: "close", tab: "commit" });
      detailsHidden.set(hidden);
    };
    hideDetails();
    return history.subscribe(hideDetails);
  }, [history, store]);
  const active = state.open && !changes ? state.active : null;
  if (active !== null && active !== lastTab) setLastTab(active);
  const tabs = commitTabs(state);
  const tab =
    active ??
    (lastTab !== undefined && tabs.includes(lastTab)
      ? lastTab
      : (tabs.at(-1) ?? null));

  const hidden = useStore(detailsHidden);
  const keepsHidden = () =>
    detailsHidden.getSnapshot() && !showsDetails(store.getSnapshot());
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
    tab: (changes ? !hidden : state.open) ? tab : null,
    toggleDetails: () => {
      const snapshot = store.getSnapshot();
      if (snapshot.open && snapshot.active === "changes") {
        hidChanges.current = true;
        detailsHidden.set(true);
        dispatch({ type: "visibility", open: false });
      } else if (hidChanges.current && !snapshot.open) {
        detailsHidden.set(false);
        dispatch({ type: "open", kind: "changes" });
      } else if (showsDetails(snapshot)) {
        detailsHidden.set(true);
        dispatch({ type: "visibility", open: false });
      } else if (tab !== null) dispatch({ type: "select", tab });
      else if (selection.current !== undefined) openCommit(selection.current);
      else dispatch({ type: "open", kind: "changes" });
    },
    showChanges: () => {
      hidChanges.current = false;
      dispatch({ type: "open", kind: "changes" });
    },
    showCommits: () => {
      const { active } = store.getSnapshot();
      if (active === "stash" && selection.current !== undefined)
        return openCommit(selection.current);
      if (screenOf(store.getSnapshot()) !== "changes") return;
      if (keepsHidden()) store.dispatch({ type: "visibility", open: false });
      else if (tab !== null && tab !== "commit")
        store.dispatch({ type: "select", tab });
      else if (selection.current !== undefined) openCommit(selection.current);
      else store.dispatch({ type: "visibility", open: false });
    },
    keepTab: (oid: string) => {
      followed.current = oid;
    },
    select: (oid: string | undefined) => {
      if (oid === undefined) return;
      hidChanges.current &&= selection.current === oid;
      const snapshot = store.getSnapshot();
      const first = selectedIn.current !== store;
      const following = followed.current === oid;
      selection.current = oid;
      selectedIn.current = store;
      followed.current = undefined;
      if (keepsHidden()) {
        if (snapshot.tabs.includes("commit"))
          store.dispatch({ type: "input", kind: "commit", input: oid });
        return;
      }
      const elsewhere =
        screenOf(snapshot) === "changes" ||
        following ||
        (first && snapshot.open && snapshot.active !== null);
      if (!elsewhere || snapshot.active === "commit") openCommit(oid);
      else if (snapshot.tabs.includes("commit"))
        store.dispatch({ type: "input", kind: "commit", input: oid });
    },
  };
}

export function useFirstCommitScreen(head: string | undefined) {
  const { store } = useWorkspacePanel();
  const unborn = isUnborn(head);
  useEffect(() => {
    if (unborn && store.getSnapshot().tabs.length === 0)
      store.dispatch({ type: "open", kind: "changes" });
  }, [store, unborn]);
}

function hasDetails(state: WorkspacePanelState) {
  return commitTabs(state).length > 0;
}

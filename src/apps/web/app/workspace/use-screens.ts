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
} from "#web/features/workspace-panel/workspace-panel-state.ts";
import { useWorktreeState } from "#web/platform/query/repository-scope.tsx";
import { createStoredStore } from "#web/platform/store/stored-store.ts";

const detailsClosed = createStoredStore(
  "rebase:commit-details-closed:v1",
  (saved) => saved === true,
);

export type Screens = ReturnType<typeof useScreens>;

export function useScreens(history: RepositoryHistory | undefined) {
  const { state, dispatch, store } = useWorkspacePanel();
  const selection = useRef<string | undefined>(undefined);
  const selectedIn = useRef<typeof store>(undefined);
  const followed = useRef<string | undefined>(undefined);
  const [lastTab, setLastTab] = useWorktreeState<WorkspacePanelTab>();
  const changes = screenOf(state) === "changes";
  useEffect(() => {
    let had = hasDetails(store.getSnapshot());
    return store.subscribe(() => {
      const has = hasDetails(store.getSnapshot());
      if (has !== had && usesNewUi()) detailsClosed.set(!has);
      had = has;
    });
  }, [store]);
  useEffect(() => {
    if (history === undefined) return;
    const hideDetails = () => {
      if (history.getSnapshot().synchronization !== "paused") return;
      const closed = detailsClosed.getSnapshot();
      selection.current = undefined;
      store.dispatch({ type: "close", tab: "commit" });
      detailsClosed.set(closed);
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

  const keepsClosed = () =>
    detailsClosed.getSnapshot() && !hasDetails(store.getSnapshot());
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
      if (screenOf(store.getSnapshot()) !== "changes") return;
      if (tab !== null && tab !== "commit")
        store.dispatch({ type: "select", tab });
      else if (selection.current !== undefined && !keepsClosed())
        openCommit(selection.current);
      else store.dispatch({ type: "visibility", open: false });
    },
    keepTab: (oid: string) => {
      followed.current = oid;
    },
    select: (oid: string | undefined) => {
      if (oid === undefined) return;
      const snapshot = store.getSnapshot();
      const first = selectedIn.current !== store;
      const following = followed.current === oid;
      selection.current = oid;
      selectedIn.current = store;
      followed.current = undefined;
      if (keepsClosed()) return;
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

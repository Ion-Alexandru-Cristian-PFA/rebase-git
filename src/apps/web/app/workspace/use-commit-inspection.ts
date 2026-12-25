import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import type { CommitGraphHandle } from "#web/features/commit-graph/commit-graph.tsx";
import {
  type CommitInput,
  type CommitMatch,
  commitInputOid,
} from "#web/features/commit-inspection/commit-input.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";

export function useCommitInspection(connected: boolean) {
  const { state, dispatch, store } = useWorkspacePanel();
  const graphRef = useRef<CommitGraphHandle>(null);
  const selection = useRef<string | undefined>(undefined);
  const hadTab = useRef(false);
  useEffect(() => {
    const hasTab = state.tabs.includes("commit");
    if (hadTab.current && !hasTab) graphRef.current?.focusSelection();
    hadTab.current = hasTab;
  }, [state.tabs]);
  useEffect(() => {
    const leaveDetails = (event: KeyboardEvent) => {
      const { active, open, expanded } = store.getSnapshot();
      const { target } = event;
      if (
        event.key !== "Escape" ||
        event.isComposing ||
        event.defaultPrevented ||
        !(target instanceof Element)
      )
        return;
      const coversGraph = open && expanded === true;
      const inside =
        target.closest("[data-workspace-panel-tabs]") !== null ||
        (coversGraph &&
          (target === document.body ||
            target.closest(
              "[data-workspace-panel-controls],#commit-details",
            ) !== null));
      if (!inside || (!coversGraph && active !== "commit")) return;
      event.preventDefault();
      if (coversGraph)
        flushSync(() => store.dispatch({ type: "expand", expanded: false }));
      if (active === "commit") graphRef.current?.focusSelection();
    };
    window.addEventListener("keydown", leaveDetails);
    return () => window.removeEventListener("keydown", leaveDetails);
  }, [store]);
  const open = (input: CommitInput) =>
    dispatch({
      type: "open",
      kind: "commit",
      ...(commitInputOid(store.getSnapshot().inputs?.commit) === input
        ? {}
        : { input }),
    });
  return {
    graphRef,
    open,
    openInGraph: (oid: string) => {
      open(oid);
      graphRef.current
        ?.navigateToOid(oid, undefined, { keepFocus: true })
        .catch(() => undefined);
    },
    openMatch: (oid: string, match: CommitMatch) =>
      dispatch({
        type: "open",
        kind: "commit",
        input: { oid, match },
        focus: false,
      }),
    select: (oid: string | undefined) => {
      if (oid === undefined) {
        return;
      }
      const previous = selection.current;
      selection.current = oid;
      if (previous === undefined || previous === oid) {
        return;
      }
      const snapshot = store.getSnapshot();
      if (
        snapshot.open &&
        snapshot.tabs.includes("commit") &&
        connected &&
        commitInputOid(snapshot.inputs?.commit) !== oid
      )
        dispatch({ type: "input", kind: "commit", input: oid });
    },
  };
}

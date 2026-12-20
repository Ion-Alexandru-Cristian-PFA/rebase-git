import {
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type CommitGraphSelection,
  type CommitGraphSelectionMode,
  emptySelection,
  reconcile,
  type SelectedCommits,
  selectAll,
  selectCommit,
  selectedCommits,
  spanBetween,
} from "#web/features/commit-graph/commit-graph-selection.ts";
import type { FarEdgeEnd } from "#web/features/repository-history/commit-lanes.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

export interface ResidentRows {
  readonly oidAt: (index: number) => string | undefined;
  readonly indexOf: (oid: string) => number | undefined;
}

export function useCommitGraphSelection({
  history,
  scope,
  version,
  total,
  resident,
  pageSize,
  merges,
  toggleMerge,
  followFarEdge,
  scrollToIndex,
  onSelectionIntent,
  onActiveCommitChange,
}: {
  readonly history: RepositoryHistory | undefined;
  readonly scope: HistoryScopeQuery | undefined;
  readonly version: string | undefined;
  readonly total: number;
  readonly resident: ResidentRows;
  readonly pageSize: number;
  readonly merges: ReadonlyMap<string, "collapsed" | "expanded">;
  readonly toggleMerge: (oid: string, expand: boolean) => void;
  readonly followFarEdge: (
    oid: string,
    direction: FarEdgeEnd["direction"],
  ) => boolean;
  readonly scrollToIndex: (index: number) => void;
  readonly onSelectionIntent?: () => void;
  readonly onActiveCommitChange?:
    | ((oid: string | undefined) => void)
    | undefined;
}) {
  const [selection, setSelection] = useState(emptySelection);
  const current = useRef(selection);
  const intent = useRef(0);
  const selectingAll = useRef<{
    request: number;
    openMenu?: (selected: SelectedCommits) => void;
  } | null>(null);
  const activeChanged = useRef(onActiveCommitChange);
  useLayoutEffect(() => {
    activeChanged.current = onActiveCommitChange;
  });
  const update = (next: CommitGraphSelection) => {
    const previous = current.current.activeOid;
    current.current = next;
    setSelection(next);
    if (next.activeOid !== previous) activeChanged.current?.(next.activeOid);
  };
  const oidsBetween = async (from: number, to: number) => {
    const oids: string[] = [];
    for (let index = from; index <= to; index += 1) {
      const oid = resident.oidAt(index);
      if (oid === undefined) break;
      oids.push(oid);
    }
    if (oids.length === to - from + 1) return oids;
    if (history === undefined || scope === undefined) return undefined;
    return history.ask({ _tag: "Oids", scope, start: from, end: to + 1 });
  };

  const reconcileSelection = useEffectEvent(() => {
    const request = ++intent.current;
    void reconcile(history, scope, current.current, total, oidsBetween).then(
      (next) => {
        if (next !== undefined && request === intent.current) update(next);
      },
      () => undefined,
    );
  });
  useEffect(() => {
    if (version !== undefined) reconcileSelection();
  }, [version]);

  const select = (
    oid: string,
    index: number,
    mode: CommitGraphSelectionMode = "replace",
  ) => {
    const request = ++intent.current;
    const state = current.current;
    if (mode !== "range") {
      update(selectCommit(state, oid, index, mode));
      return;
    }
    const anchorIndex = state.anchorIndex ?? index;
    const anchorOid = state.anchorOid ?? oid;
    const span = spanBetween(
      { oid: anchorOid, index: anchorIndex },
      { oid, index },
    );
    if (span !== undefined) {
      update({
        selectedOids: [],
        span,
        activeOid: oid,
        activeIndex: index,
        anchorOid,
        anchorIndex,
      });
      return;
    }
    update({ ...state, activeOid: oid, activeIndex: index });
    void oidsBetween(
      Math.min(anchorIndex, index),
      Math.max(anchorIndex, index),
    ).then(
      (oids) => {
        if (oids === undefined || request !== intent.current) return;
        update({
          selectedOids: oids,
          span: undefined,
          activeOid: oid,
          activeIndex: index,
          anchorOid,
          anchorIndex,
        });
      },
      () => undefined,
    );
  };

  const move = (target: number, mode: CommitGraphSelectionMode = "replace") => {
    if (total === 0) return;
    const index = Math.max(0, Math.min(total - 1, target));
    const oid = resident.oidAt(index);
    onSelectionIntent?.();
    scrollToIndex(index);
    if (oid !== undefined) {
      select(oid, index, mode);
      return;
    }
    const request = ++intent.current;
    void oidsBetween(index, index).then(
      (oids) => {
        const found = oids?.[0];
        if (found !== undefined && request === intent.current)
          select(found, index, mode);
      },
      () => undefined,
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const { activeOid, activeIndex } = current.current;
    if (
      (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
      activeOid !== undefined &&
      merges.has(activeOid)
    ) {
      event.preventDefault();
      toggleMerge(activeOid, event.key === "ArrowRight");
      return;
    }
    if (
      event.altKey &&
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      activeOid !== undefined &&
      followFarEdge(activeOid, event.key === "ArrowDown" ? "down" : "up")
    ) {
      event.preventDefault();
      return;
    }
    const modifier = event.metaKey || event.ctrlKey;
    const mode = event.shiftKey ? "range" : modifier ? "activate" : "replace";
    const destination =
      event.key === "ArrowDown"
        ? activeIndex + 1
        : event.key === "ArrowUp"
          ? activeIndex - 1
          : event.key === "PageDown"
            ? activeIndex + pageSize
            : event.key === "PageUp"
              ? activeIndex - pageSize
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? total - 1
                  : undefined;
    if (destination !== undefined) {
      event.preventDefault();
      move(destination, mode);
    } else if (
      (event.key === " " || event.key === "Enter") &&
      activeOid !== undefined
    ) {
      event.preventDefault();
      onSelectionIntent?.();
      select(
        activeOid,
        activeIndex,
        event.key === " " ? (event.shiftKey ? "range" : "toggle") : "replace",
      );
    } else if (event.key === "Escape") {
      event.preventDefault();
      onSelectionIntent?.();
      intent.current += 1;
      update({ ...current.current, selectedOids: [], span: undefined });
    } else if (modifier && event.key.toLowerCase() === "a") {
      event.preventDefault();
      if (total === 0) return;
      onSelectionIntent?.();
      const request = ++intent.current;
      selectingAll.current = { request };
      void selectAll(total, oidsBetween).then(
        (all) => {
          if (request !== intent.current) return;
          const menu = selectingAll.current?.openMenu;
          selectingAll.current = null;
          if (all === undefined) return;
          const next = { ...current.current, ...all };
          update(next);
          menu?.(selectedCommits(next));
        },
        () => {
          if (request === intent.current) selectingAll.current = null;
        },
      );
    }
  };

  const onClick = (oid: string, event: MouseEvent) => {
    const index = resident.indexOf(oid);
    if (index === undefined) return;
    onSelectionIntent?.();
    select(
      oid,
      index,
      event.shiftKey
        ? "range"
        : event.metaKey || event.ctrlKey
          ? "toggle"
          : "replace",
    );
  };

  const selected = useMemo(() => selectedCommits(selection), [selection]);
  return {
    selection,
    selected,
    select,
    move,
    onKeyDown,
    onClick,
    isSelectingAll: () => selectingAll.current?.request === intent.current,
    withSelection: (openMenu: (selected: SelectedCommits) => void) => {
      const pending = selectingAll.current;
      if (pending?.request === intent.current) pending.openMenu = openMenu;
      else openMenu(selectedCommits(current.current));
    },
    cancel: () => {
      selectingAll.current = null;
      intent.current += 1;
    },
  };
}

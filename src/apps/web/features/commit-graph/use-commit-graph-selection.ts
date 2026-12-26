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
  type GraphOpening,
  inspectedOid,
  landingCommit,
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
import { isShortcut } from "#web/features/shortcuts/shortcuts.tsx";

export interface ResidentRows {
  readonly oidAt: (index: number) => string | undefined;
  readonly indexOf: (oid: string) => number | undefined;
}

interface SelectionMenu {
  readonly oid: string;
  readonly open: (selected: SelectedCommits, index: number) => void;
}

type Destination = number | "first" | "last";

type PendingSelection =
  | { readonly type: "all"; readonly menu?: SelectionMenu | undefined }
  | { readonly type: "range"; readonly oid: string }
  | {
      readonly type: "move";
      readonly target: Destination;
      readonly mode: CommitGraphSelectionMode;
    };

export function useCommitGraphSelection({
  history,
  scope,
  version,
  revision,
  total,
  resident,
  opening,
  pageSize,
  merges,
  toggleMerge,
  followFarEdge,
  scrollToIndex,
  revealIndex,
  onSelectionIntent,
  onActiveCommitChange,
}: {
  readonly history: RepositoryHistory | undefined;
  readonly scope: HistoryScopeQuery | undefined;
  readonly version: string | undefined;
  readonly revision: number | undefined;
  readonly total: number;
  readonly resident: ResidentRows;
  readonly opening: GraphOpening;
  readonly pageSize: number;
  readonly merges: ReadonlyMap<string, "collapsed" | "expanded">;
  readonly toggleMerge: (oid: string, expand: boolean) => void;
  readonly followFarEdge: (
    oid: string,
    direction: FarEdgeEnd["direction"],
  ) => boolean;
  readonly scrollToIndex: (index: number) => void;
  readonly revealIndex: (index: number) => void;
  readonly onSelectionIntent?: () => void;
  readonly onActiveCommitChange?:
    | ((oid: string | undefined) => void)
    | undefined;
}) {
  const [selection, setSelection] = useState(emptySelection);
  const current = useRef(selection);
  const intent = useRef(0);
  const pending = useRef<PendingSelection | undefined>(undefined);
  const arrival = useRef<{
    key: string;
    state: "opening" | "head" | "switched" | "chosen";
    branch?: string | undefined;
  }>({ key: opening.key, state: "opening" });
  const [landed, setLanded] = useState<{ readonly index: number }>();
  const activeChanged = useRef(onActiveCommitChange);
  useLayoutEffect(() => {
    activeChanged.current = onActiveCommitChange;
  });
  const begin = (next?: PendingSelection) => {
    arrival.current = { key: opening.key, state: "chosen" };
    pending.current = next;
    intent.current += 1;
    return intent.current;
  };
  const finish = (request: number) => {
    if (request !== intent.current) return false;
    pending.current = undefined;
    return true;
  };
  const finishAnswered = (request: number) =>
    history?.getSnapshot().revision === revision && finish(request);
  const update = (next: CommitGraphSelection, chosen = false) => {
    const previous = inspectedOid(current.current);
    current.current = next;
    setSelection(next);
    if (chosen || inspectedOid(next) !== previous)
      activeChanged.current?.(next.activeOid);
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

  const select = (
    oid: string,
    index: number,
    mode: CommitGraphSelectionMode = "replace",
    interrupted: PendingSelection = { type: "range", oid },
  ) => {
    const request = begin(mode === "range" ? interrupted : undefined);
    const state = current.current;
    if (mode !== "range") {
      update(selectCommit(state, oid, index, mode), mode === "replace");
      return;
    }
    const anchorIndex = state.anchorIndex ?? index;
    const anchorOid = state.anchorOid ?? oid;
    const span = spanBetween(
      { oid: anchorOid, index: anchorIndex },
      { oid, index },
    );
    if (span !== undefined) {
      finish(request);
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
        if (!finishAnswered(request) || oids === undefined) return;
        update({
          selectedOids: oids,
          span: undefined,
          activeOid: oid,
          activeIndex: index,
          anchorOid,
          anchorIndex,
        });
      },
      () => finish(request),
    );
  };

  const move = (
    target: Destination,
    mode: CommitGraphSelectionMode = "replace",
  ) => {
    if (total === 0) return;
    const index =
      target === "first"
        ? 0
        : target === "last"
          ? total - 1
          : Math.max(0, Math.min(total - 1, target));
    const oid = resident.oidAt(index);
    const interrupted =
      typeof target === "number"
        ? undefined
        : ({ type: "move", target, mode } as const);
    onSelectionIntent?.();
    scrollToIndex(index);
    if (oid !== undefined) {
      select(oid, index, mode, interrupted);
      return;
    }
    const request = begin(interrupted ?? { type: "move", target: index, mode });
    void oidsBetween(index, index).then(
      (oids) => {
        const found = oids?.[0];
        if (finishAnswered(request) && found !== undefined)
          select(found, index, mode, interrupted);
      },
      () => finish(request),
    );
  };

  const openMenu = (menu: SelectionMenu) => {
    const index = resident.indexOf(menu.oid);
    if (index !== undefined) menu.open(selectedCommits(current.current), index);
  };

  const selectEverything = (menu?: SelectionMenu) => {
    const request = begin({ type: "all", menu });
    void selectAll(total, oidsBetween).then(
      (all) => {
        const finished = pending.current;
        if (!finishAnswered(request) || all === undefined) return;
        update({ ...current.current, ...all });
        if (finished?.type === "all" && finished.menu !== undefined)
          openMenu(finished.menu);
      },
      () => finish(request),
    );
  };

  const reconcileSelection = useEffectEvent(() => {
    const request = ++intent.current;
    const previous = current.current;
    if (arrival.current.key !== opening.key)
      arrival.current = { key: opening.key, state: "opening" };
    else if (
      arrival.current.state === "head" &&
      arrival.current.branch !== opening.branch
    )
      arrival.current = { key: opening.key, state: "switched" };
    const { state } = arrival.current;
    const landing =
      state === "opening" || state === "switched"
        ? landingCommit(history, scope, {
            selected: state === "opening" ? opening.selected : undefined,
            head: opening.head,
          })
        : Promise.resolve(undefined);
    const settle = async () => {
      const found = await landing;
      if (found === undefined)
        return opening.loading &&
          opening.head !== undefined &&
          arrival.current.state === "opening" &&
          inspectedOid(previous) === undefined
          ? emptySelection
          : reconcile(history, scope, previous, total, oidsBetween);
      const { oid, index } = found;
      if (oid === opening.selected)
        return selectCommit(emptySelection, oid, index, "replace");
      return previous.activeOid === oid
        ? reconcile(history, scope, previous, total, oidsBetween)
        : {
            ...emptySelection,
            activeOid: oid,
            activeIndex: index,
            anchorOid: oid,
            anchorIndex: index,
          };
    };
    void Promise.all([settle(), landing]).then(
      ([next, found]) => {
        const interrupted = pending.current;
        if (!finish(request) || next === undefined) return;
        if (found !== undefined) {
          if (found.oid === opening.selected) arrival.current.state = "chosen";
          else {
            if (opening.headKnown)
              arrival.current = {
                key: opening.key,
                state: "head",
                branch: opening.branch,
              };
            if (found.oid !== previous.activeOid)
              setLanded({ index: found.index });
          }
        }
        update(next, found !== undefined);
        if (total === 0 || interrupted === undefined) return;
        if (interrupted.type === "all") selectEverything(interrupted.menu);
        else if (interrupted.type === "move")
          move(
            typeof interrupted.target === "number"
              ? interrupted.target + next.activeIndex - previous.activeIndex
              : interrupted.target,
            interrupted.mode,
          );
        else if (next.activeOid === interrupted.oid)
          select(interrupted.oid, next.activeIndex, "range");
      },
      () => finish(request),
    );
  });
  const moment =
    version === undefined
      ? undefined
      : JSON.stringify([
          version,
          opening.key,
          opening.head,
          opening.headKnown,
          opening.loading,
        ]);
  useEffect(() => {
    if (moment !== undefined) reconcileSelection();
  }, [moment]);
  const reveal = useEffectEvent(revealIndex);
  useEffect(() => {
    if (landed !== undefined) reveal(landed.index);
  }, [landed]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const { activeOid, activeIndex } = current.current;
    if (
      (isShortcut("unfoldMerge", event) || isShortcut("foldMerge", event)) &&
      activeOid !== undefined &&
      merges.has(activeOid)
    ) {
      event.preventDefault();
      toggleMerge(activeOid, isShortcut("unfoldMerge", event));
      return;
    }
    const follow = isShortcut("followDown", event)
      ? "down"
      : isShortcut("followUp", event)
        ? "up"
        : undefined;
    if (follow !== undefined && activeOid !== undefined) {
      event.preventDefault();
      followFarEdge(activeOid, follow);
      return;
    }
    if (event.altKey) return;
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
                ? "first"
                : event.key === "End"
                  ? "last"
                  : undefined;
    if (destination !== undefined) {
      event.preventDefault();
      move(destination, mode);
    } else if (
      (event.key === " " || event.key === "Enter") &&
      activeOid !== undefined
    ) {
      event.preventDefault();
      if (event.repeat && event.key === " ") return;
      onSelectionIntent?.();
      select(
        activeOid,
        activeIndex,
        event.key === " " ? (event.shiftKey ? "range" : "toggle") : "replace",
      );
    } else if (event.key === "Escape") {
      event.preventDefault();
      onSelectionIntent?.();
      begin();
      update({ ...current.current, selectedOids: [], span: undefined });
    } else if (isShortcut("selectAll", event)) {
      event.preventDefault();
      if (total === 0) return;
      onSelectionIntent?.();
      selectEverything();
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
    first: () => move("first", "replace"),
    onClick,
    arrived: () =>
      arrival.current.key === opening.key &&
      (arrival.current.state !== "opening" || opening.head === undefined),
    chosenOid: () =>
      arrival.current.state === "chosen"
        ? inspectedOid(current.current)
        : undefined,
    isSelectingAll: () => pending.current?.type === "all",
    withSelection: (menu: SelectionMenu) => {
      if (pending.current?.type === "all")
        pending.current = { type: "all", menu };
      else openMenu(menu);
    },
    forgetMenu: () => {
      if (pending.current?.type === "all") pending.current = { type: "all" };
    },
    cancel: () => {
      begin();
    },
  };
}

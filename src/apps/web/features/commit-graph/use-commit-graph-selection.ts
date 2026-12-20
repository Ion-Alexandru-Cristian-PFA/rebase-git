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
import { maximumCherryPickCommits } from "#contracts/repository-operations/repository-operations.contract.ts";
import { maximumPlanCommits } from "#web/features/rebase/rebase-plan.ts";
import type { FarEdgeEnd } from "#web/features/repository-history/commit-lanes.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

export type CommitGraphSelectionMode =
  | "replace"
  | "toggle"
  | "range"
  | "activate";

const maximumListedCommits = Math.max(
  maximumCherryPickCommits,
  maximumPlanCommits,
);

interface SpanEdge {
  readonly oid: string;
  readonly index: number;
}

interface SelectionSpan {
  readonly first: SpanEdge;
  readonly last: SpanEdge;
}

export interface CommitGraphSelection {
  readonly selectedOids: readonly string[];
  readonly span: SelectionSpan | undefined;
  readonly activeOid?: string;
  readonly activeIndex: number;
  readonly anchorOid?: string;
  readonly anchorIndex?: number;
}

const emptySelection: CommitGraphSelection = {
  selectedOids: [],
  span: undefined,
  activeIndex: 0,
};

export interface SelectedCommits {
  readonly count: number;
  readonly oids: readonly string[] | undefined;
  readonly has: (oid: string, index: number | undefined) => boolean;
}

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

function selectCommit(
  state: CommitGraphSelection,
  oid: string,
  index: number,
  mode: Exclude<CommitGraphSelectionMode, "range">,
): CommitGraphSelection {
  if (mode === "activate")
    return { ...state, activeOid: oid, activeIndex: index };
  if (mode === "replace")
    return {
      selectedOids: [oid],
      span: undefined,
      activeOid: oid,
      activeIndex: index,
      anchorOid: oid,
      anchorIndex: index,
    };
  const selected = state.selectedOids.includes(oid)
    ? state.selectedOids.filter((candidate) => candidate !== oid)
    : [...state.selectedOids, oid];
  return {
    selectedOids: state.span === undefined ? selected : [oid],
    span: undefined,
    activeOid: oid,
    activeIndex: index,
    anchorOid: oid,
    anchorIndex: index,
  };
}

function spanBetween(from: SpanEdge, to: SpanEdge) {
  const [first, last] = from.index <= to.index ? [from, to] : [to, from];
  return last.index - first.index + 1 > maximumListedCommits
    ? { first, last }
    : undefined;
}

function selectedCommits({
  selectedOids,
  span,
}: CommitGraphSelection): SelectedCommits {
  if (span === undefined) {
    const oids = new Set(selectedOids);
    return {
      count: selectedOids.length,
      oids: selectedOids,
      has: (oid) => oids.has(oid),
    };
  }
  return {
    count: span.last.index - span.first.index + 1,
    oids: undefined,
    has: (_oid, index) =>
      index !== undefined &&
      index >= span.first.index &&
      index <= span.last.index,
  };
}

async function selectAll(
  total: number,
  oidsBetween: (
    from: number,
    to: number,
  ) => Promise<readonly string[] | undefined>,
) {
  if (total <= maximumListedCommits) {
    const oids = await oidsBetween(0, total - 1);
    return oids?.length === total
      ? { selectedOids: oids, span: undefined }
      : undefined;
  }
  const [first, last] = await Promise.all([
    oidsBetween(0, 0),
    oidsBetween(total - 1, total - 1),
  ]);
  const firstOid = first?.[0];
  const lastOid = last?.[0];
  return firstOid === undefined || lastOid === undefined
    ? undefined
    : {
        selectedOids: [],
        span: spanBetween(
          { oid: firstOid, index: 0 },
          { oid: lastOid, index: total - 1 },
        ),
      };
}

async function reconcile(
  history: RepositoryHistory | undefined,
  scope: HistoryScopeQuery | undefined,
  state: CommitGraphSelection,
  total: number,
  oidsBetween: (
    from: number,
    to: number,
  ) => Promise<readonly string[] | undefined>,
): Promise<CommitGraphSelection | undefined> {
  if (history === undefined || scope === undefined) return undefined;
  if (total === 0) return emptySelection;
  const tracked = [
    ...new Set([
      ...state.selectedOids,
      ...(state.activeOid === undefined ? [] : [state.activeOid]),
      ...(state.anchorOid === undefined ? [] : [state.anchorOid]),
      ...(state.span === undefined
        ? []
        : [state.span.first.oid, state.span.last.oid]),
    ]),
  ];
  const located =
    tracked.length === 0
      ? []
      : await history.ask({ _tag: "Locate", scope, oids: tracked });
  const positions = new Map(
    tracked.flatMap((oid, index) => {
      const row = located[index];
      return row === undefined ? [] : [[oid, row] as const];
    }),
  );
  const activeRow =
    state.activeOid === undefined ? undefined : positions.get(state.activeOid);
  const activeIndex =
    activeRow ?? Math.max(0, Math.min(state.activeIndex, total - 1));
  const activeOid =
    activeRow !== undefined
      ? state.activeOid
      : (await oidsBetween(activeIndex, activeIndex))?.[0];
  const anchorRow =
    state.anchorOid === undefined ? undefined : positions.get(state.anchorOid);
  const selected =
    state.span === undefined
      ? {
          selectedOids: state.selectedOids
            .filter((oid) => positions.has(oid))
            .sort(
              (left, right) =>
                (positions.get(left) ?? 0) - (positions.get(right) ?? 0),
            ),
          span: undefined,
        }
      : await locatedSpan(state.span, positions, oidsBetween);
  return {
    ...selected,
    activeIndex,
    ...(activeOid === undefined ? {} : { activeOid }),
    ...(anchorRow === undefined || state.anchorOid === undefined
      ? activeOid === undefined
        ? {}
        : { anchorOid: activeOid, anchorIndex: activeIndex }
      : { anchorOid: state.anchorOid, anchorIndex: anchorRow }),
  };
}

async function locatedSpan(
  { first, last }: SelectionSpan,
  positions: ReadonlyMap<string, number>,
  oidsBetween: (
    from: number,
    to: number,
  ) => Promise<readonly string[] | undefined>,
) {
  const firstIndex = positions.get(first.oid);
  const lastIndex = positions.get(last.oid);
  if (firstIndex === undefined || lastIndex === undefined)
    return { selectedOids: [], span: undefined };
  const span = spanBetween(
    { oid: first.oid, index: firstIndex },
    { oid: last.oid, index: lastIndex },
  );
  if (span !== undefined) return { selectedOids: [], span };
  return {
    selectedOids:
      (await oidsBetween(
        Math.min(firstIndex, lastIndex),
        Math.max(firstIndex, lastIndex),
      )) ?? [],
    span: undefined,
  };
}

import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type { CommitGraphSelectionMode } from "#web/features/commit-graph/commit-graph-selection.ts";
import type { CommitGraphViewportHandle } from "#web/features/commit-graph/components/commit-graph-virtual-window.tsx";
import { historyLabelTarget } from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import { graphRowHeight } from "#web/features/commit-graph/layout/graph-geometry.ts";
import type { HistorySelection } from "#web/features/commit-graph/scope/history-scope.ts";
import { useCommitGraphSelection } from "#web/features/commit-graph/use-commit-graph-selection.ts";
import {
  useGraphPlace,
  useSaveGraphPlace,
} from "#web/features/commit-graph/use-graph-place.ts";
import { useGraphRows } from "#web/features/commit-graph/use-graph-rows.ts";
import {
  isUnborn,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import type { FarEdgeEnd } from "#web/features/repository-history/commit-lanes.ts";
import { useRepositoryHistoryOrder } from "#web/features/repository-history/history-order.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { HistoryRow } from "#web/features/repository-history/history-worker-protocol.ts";
import {
  emptyHistorySnapshot,
  type RepositoryHistory,
} from "#web/features/repository-history/repository-history.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { createStore } from "#web/platform/store/store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const emptyHistory = createStore(emptyHistorySnapshot);
const noRows: readonly HistoryRow[] = [];

export interface NavigateOptions {
  readonly follow?: boolean;
  readonly keepFocus?: boolean;
}

export function useCommitGraphView({
  history,
  historyIdentity,
  roots,
  scrollRef,
  viewportRef,
  onRevealHistoryRef,
  onActiveCommitChange,
}: {
  readonly history: RepositoryHistory | undefined;
  readonly historyIdentity: {
    readonly environmentId: string;
    readonly repositoryId: string;
  };
  readonly roots: readonly RepositoryHistoryRefTarget[] | undefined;
  readonly scrollRef: RefObject<HTMLTableElement | null>;
  readonly viewportRef: RefObject<CommitGraphViewportHandle | null>;
  readonly onRevealHistoryRef: (target: HistorySelection) => void;
  readonly onActiveCommitChange: (oid: string | undefined) => void;
}) {
  const worktreePath = useRepositoryScope()?.worktreePath;
  const placeKey = JSON.stringify([
    historyIdentity.environmentId,
    historyIdentity.repositoryId,
    worktreePath,
  ]);
  const savedPlace = useGraphPlace(placeKey);
  const place = savedPlace.getSnapshot();
  const [shownPlace, setShownPlace] = useState(placeKey);
  const [expanded, setExpanded] = useState<
    ReadonlyMap<string, readonly string[]>
  >(() => new Map(place?.expanded));
  if (shownPlace !== placeKey) {
    setShownPlace(placeKey);
    setExpanded(new Map(place?.expanded));
  }
  const activeHead = useActiveHead();
  const head = activeHead?.commit;
  const refsRestored = useScopedRepositoryRefs().restored;
  const order = useRepositoryHistoryOrder(
    historyIdentity.environmentId,
    historyIdentity.repositoryId,
  );
  const snapshot = useStore(history ?? emptyHistory);
  const [pageSize, setPageSize] = useState(12);
  const [pending, setPending] = useState<{
    readonly oid: string;
    readonly mode: CommitGraphSelectionMode;
  }>();
  const scopeQuery: HistoryScopeQuery | undefined =
    roots === undefined
      ? undefined
      : {
          roots,
          order,
          expanded: [...expanded].flatMap(([childOid, parents]) =>
            parents.map((parentOid) => ({ childOid, parentOid })),
          ),
        };
  const activeOid = useRef<string | undefined>(undefined);
  const rows = useGraphRows({
    history,
    scope: scopeQuery,
    revision: snapshot.revision,
    scrollRef,
    activeOid,
    place: { key: placeKey, top: place?.top },
  });
  const answer = rows.answer;
  const current = rows.loading ? undefined : answer;
  const start = answer?.start ?? 0;
  const windowRows = answer?.rows ?? noRows;
  const total = answer?.total ?? 0;
  const laneRows = windowRows.map((row) => row.lane);
  const oids = useMemo(
    () => windowRows.map((row) => row.commit.oid),
    [windowRows],
  );
  const merges = new Map(
    windowRows.flatMap((row) =>
      row.merge === undefined
        ? []
        : [
            [
              row.commit.oid,
              expanded.has(row.commit.oid)
                ? ("expanded" as const)
                : ("collapsed" as const),
            ] as const,
          ],
    ),
  );
  const shownMerges = new Map(
    windowRows.flatMap((row) =>
      row.merge === undefined ? [] : [[row.commit.oid, row.merge] as const],
    ),
  );
  const farEdgeEnds = farEdgeEndsOf(windowRows);
  const resident = {
    oidAt: (index: number) => current?.rows[index - current.start]?.commit.oid,
    indexOf: (oid: string) => {
      const found =
        current?.rows.findIndex((row) => row.commit.oid === oid) ?? -1;
      return found < 0 || current === undefined
        ? undefined
        : current.start + found;
    },
  };
  const navigationIntent = useRef(0);
  const beginNavigation = () => {
    navigationIntent.current += 1;
    navigation.cancel();
    setPending(undefined);
    return navigationIntent.current;
  };

  const toggleMerge = (oid: string, expand: boolean) => {
    const offset = windowRows.findIndex(
      (candidate) => candidate.commit.oid === oid,
    );
    const row = windowRows[offset];
    const index = start + offset;
    if (row === undefined || row.commit.parents.length < 2) return;
    beginNavigation();
    navigation.select(oid, index, "activate");
    setExpanded((previous) => {
      if (expand === previous.has(oid)) return previous;
      const next = new Map(previous);
      if (expand) next.set(oid, row.commit.parents.slice(1));
      else next.delete(oid);
      return next;
    });
    scrollRef.current?.focus();
  };

  const followFarEdge = (oid: string, direction: FarEdgeEnd["direction"]) => {
    const target = farEdgeEnds.get(`${oid}\0${direction}`);
    if (target === undefined) return false;
    void navigateToOid(target).catch(() => undefined);
    return true;
  };

  const navigation = useCommitGraphSelection({
    history,
    scope: current?.scope,
    version:
      current === undefined ? undefined : `${current.key}\0${current.revision}`,
    revision: current?.revision,
    total: current?.total ?? 0,
    resident,
    opening: {
      key: placeKey,
      selected: place?.selected,
      head: head === undefined || isUnborn(head) ? undefined : head,
      branch: activeHead?.branch,
      headKnown: !refsRestored,
      loading:
        snapshot.synchronization === "syncing" ||
        snapshot.synchronization === "idle",
    },
    pageSize,
    merges,
    toggleMerge,
    followFarEdge,
    scrollToIndex: (index) => viewportRef.current?.scrollToIndex(index),
    revealIndex: (index) => viewportRef.current?.revealIndex(index),
    onSelectionIntent: () => beginNavigation(),
    onActiveCommitChange,
  });
  useSaveGraphPlace(savedPlace, () => {
    const index = Math.round(
      (scrollRef.current?.scrollTop ?? 0) / graphRowHeight,
    );
    return worktreePath === undefined ||
      windowRows.length === 0 ||
      !navigation.arrived()
      ? undefined
      : {
          selected: navigation.chosenOid(),
          top: index === 0 ? undefined : oids[index - start],
          expanded: [...expanded],
        };
  });
  useLayoutEffect(() => {
    activeOid.current = navigation.selection.activeOid;
  });
  const selectLocated = useEffectEvent(
    (oid: string, index: number, mode: CommitGraphSelectionMode) => {
      navigation.select(oid, index, mode);
      viewportRef.current?.scrollToIndex(index);
    },
  );

  useEffect(() => {
    if (pending === undefined || history === undefined || current === undefined)
      return;
    const intent = navigationIntent.current;
    void history
      .ask({ _tag: "Locate", scope: current.scope, oids: [pending.oid] })
      .then(
        ([index]) => {
          if (
            index === undefined ||
            index >= current.total ||
            intent !== navigationIntent.current
          )
            return;
          setPending(undefined);
          selectLocated(pending.oid, index, pending.mode);
        },
        () => undefined,
      );
  }, [pending, history, current]);

  const navigateToOid = async (
    oid: string,
    signal?: AbortSignal,
    { follow = false, keepFocus = follow }: NavigateOptions = {},
  ) => {
    signal?.throwIfAborted();
    const intent = beginNavigation();
    if (history === undefined || scopeQuery === undefined)
      throw new Error("This commit isn't on the shown branches.");
    const target = await history.ask(
      { _tag: "Find", scope: scopeQuery, oid },
      signal,
    );
    signal?.throwIfAborted();
    if (intent !== navigationIntent.current) return;
    if (target === undefined)
      throw new Error("This commit isn't on the shown branches.");
    const root = target.root;
    if (follow && root !== undefined) return;
    const selection = root === undefined ? undefined : historyLabelTarget(root);
    if (selection !== undefined) onRevealHistoryRef(selection);
    if (target.expanded.length > 0)
      setExpanded((previous) => {
        const next = new Map(previous);
        for (const edge of target.expanded)
          next.set(edge.childOid, [
            ...new Set([...(next.get(edge.childOid) ?? []), edge.parentOid]),
          ]);
        return next;
      });
    setPending({ oid, mode: "replace" });
    if (!keepFocus) scrollRef.current?.focus();
  };
  const focusSelection = () => {
    if (navigation.selection.activeOid !== undefined)
      viewportRef.current?.scrollToIndex(navigation.selection.activeIndex);
    scrollRef.current?.focus();
  };
  const activeCommitOid =
    navigation.selection.activeOid !== undefined &&
    oids.includes(navigation.selection.activeOid)
      ? navigation.selection.activeOid
      : undefined;
  const menuCommitOid = () => {
    if (activeCommitOid !== undefined) return activeCommitOid;
    const index = Math.floor(
      (scrollRef.current?.scrollTop ?? 0) / graphRowHeight,
    );
    const first = resident.oidAt(index);
    return first !== undefined &&
      (navigation.selected.has(first, index) || navigation.isSelectingAll())
      ? first
      : undefined;
  };
  return {
    snapshot,
    rows,
    scopeQuery,
    start,
    total,
    windowRows,
    laneRows,
    oids,
    merges,
    shownMerges,
    resident,
    navigation,
    activeCommitOid,
    menuCommitOid,
    beginNavigation,
    toggleMerge,
    navigateToOid,
    focusSelection,
    onRange: rows.onRange,
    setPageSize,
  };
}

function farEdgeEndsOf(rows: readonly HistoryRow[]) {
  const ends = new Map<string, string>();
  for (const { lane } of rows)
    for (const { far } of [...lane.lanesBefore, ...lane.lanesAfter]) {
      const key =
        far === undefined ? undefined : `${far.from}\0${far.direction}`;
      if (key !== undefined && far !== undefined && !ends.has(key))
        ends.set(key, far.to);
    }
  return ends;
}

import {
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type KeyboardEventHandler,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { type Action, runAction } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import {
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { scrollSideways } from "#web/components/ui/horizontal-scroll.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";
import type { CherryPick } from "#web/features/cherry-pick/cherry-pick-menu.tsx";
import {
  CommitActionMenu,
  onlyCommit,
  useCommitActions,
} from "#web/features/commit-graph/commit-actions.tsx";
import type { SelectedCommits } from "#web/features/commit-graph/commit-graph-selection.ts";
import { CommitGraphCanvas } from "#web/features/commit-graph/components/commit-graph-canvas.tsx";
import type { Unsynced } from "#web/features/commit-graph/components/commit-graph-commit-cells.tsx";
import {
  CommitGraphRow,
  commitRowId,
} from "#web/features/commit-graph/components/commit-graph-row.tsx";
import {
  CommitGraphFailure,
  CommitGraphLoading,
  CommitGraphPageRetry,
  CommitGraphPaused,
} from "#web/features/commit-graph/components/commit-graph-status.tsx";
import {
  type CommitGraphViewportHandle,
  CommitGraphVirtualWindow,
} from "#web/features/commit-graph/components/commit-graph-virtual-window.tsx";
import {
  GraphRefAppearance,
  graphRefLabels,
} from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import {
  HistoryScopeStrip,
  ScopeButton,
} from "#web/features/commit-graph/components/history-scope-strip.tsx";
import { useGraphColors } from "#web/features/commit-graph/layout/graph-colors.ts";
import {
  commitGraphGutterWidth,
  graphMetadataClassName,
  graphMinimumWidth,
} from "#web/features/commit-graph/layout/graph-geometry.ts";
import {
  allBranches,
  type HistoryScope,
  type HistorySelection,
} from "#web/features/commit-graph/scope/history-scope.ts";

import {
  type NavigateOptions,
  useCommitGraphView,
} from "#web/features/commit-graph/use-commit-graph-view.ts";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import type { RebaseActions } from "#web/features/rebase/rebase-actions.ts";
import type { RewriteCommits } from "#web/features/rebase/rewrite-commits.tsx";
import {
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import {
  describeHistoryFailure,
  type RepositoryHistory,
} from "#web/features/repository-history/repository-history.ts";
import { useHistoryProgress } from "#web/features/repository-history/use-commit-dates.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { isShortcut } from "#web/features/shortcuts/shortcuts.tsx";

export interface CommitGraphHandle {
  readonly focusSelection: () => void;
  readonly navigateToOid: (
    oid: string,
    signal?: AbortSignal,
    options?: NavigateOptions,
  ) => Promise<void>;
  readonly followOid: (oid: string) => void;
  readonly inspect: (oids?: readonly string[]) => void;
}

const noUnsynced: ReadonlyMap<string, Unsynced> = new Map();
const emptyRefLabels: readonly RepositoryHistoryRefTarget[] = [];

export interface CommitGraphScope {
  readonly identity: {
    readonly environmentId: string;
    readonly repositoryId: string;
  };
  readonly roots: readonly RepositoryHistoryRefTarget[] | undefined;
  readonly scope: HistoryScope;
  readonly removableRefKeys: ReadonlySet<string>;
  readonly selections: readonly HistorySelection[];
  readonly toggleRef: (target: HistorySelection) => void;
  readonly reveal: (target: HistorySelection | undefined) => void;
  readonly reset: (() => void) | undefined;
}

export interface GraphChanges {
  readonly elsewhere: boolean;
  readonly row: (
    onKeyDown: KeyboardEventHandler,
    scopeButton: ReactNode,
  ) => ReactNode;
  readonly onEnter: () => void;
  readonly onLeave: () => void;
}

export function CommitGraph({
  ref,
  changes,
  historyScope,
  history,
  remoteProviders,
  merge,
  rebase,
  reset,
  compare,
  cherryPick,
  rewrite,
  shownDetails,
  onOpenDetails,
  onOpenChanges,
  onActiveCommitChange,
}: {
  readonly merge: MergeActions;
  readonly rebase: RebaseActions;
  readonly reset: Pick<ResetActions, "actionFor" | "undoCommitFor">;
  readonly compare: CompareActions;
  readonly cherryPick: CherryPick;
  readonly rewrite: Pick<RewriteCommits, "actions" | "open">;
  readonly shownDetails?: string | undefined;
  readonly onOpenDetails: (oid: string) => void;
  readonly onOpenChanges: () => void;
  readonly onActiveCommitChange: (oid: string | undefined) => void;
  readonly ref?: Ref<CommitGraphHandle>;
  readonly changes: GraphChanges;
  readonly historyScope: CommitGraphScope;
  readonly history: RepositoryHistory | undefined;
  readonly remoteProviders: RepositoryRefs["remoteProviders"];
}): JSX.Element {
  const { roots } = historyScope;
  const [menuOid, setMenuOid] = useState<string>();
  const scrollRef = useRef<HTMLTableElement>(null);
  const viewportRef = useRef<CommitGraphViewportHandle>(null);
  const {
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
    onRange,
    setPageSize,
  } = useCommitGraphView({
    history,
    historyIdentity: historyScope.identity,
    roots,
    scrollRef,
    viewportRef,
    onRevealHistoryRef: historyScope.reveal,
    onActiveCommitChange,
  });
  const colors = useGraphColors(history, laneRows, snapshot.refTargets);
  const checkedOut = useActiveHead();
  const labelsByOid = graphRefLabels(
    snapshot.refTargets,
    laneRows,
    roots ?? [],
    checkedOut,
  );
  const gutterWidth = commitGraphGutterWidth(laneRows);
  const inspect = (oids: readonly string[] | undefined) => {
    cherryPick.open(oids, scopeQuery);
    rewrite.open(oids, scopeQuery);
  };
  useImperativeHandle(ref, () => ({
    navigateToOid,
    followOid: (oid) =>
      void navigateToOid(oid, undefined, { follow: true }).catch(
        () => undefined,
      ),
    focusSelection,
    inspect,
  }));
  const toggleRef = (target: HistorySelection) => {
    historyScope.toggleRef(target);
    scrollRef.current?.focus();
  };
  const resetScope = () => {
    historyScope.reset?.();
    scrollRef.current?.focus();
  };
  const automatic = historyScope.scope._tag === "Automatic";
  const everyBranch = historyScope.selections.some(
    ({ _tag }) => _tag === "AllBranches",
  );
  const scopeButton = everyBranch ? (
    <ScopeButton onClick={resetScope}>Show current branch</ScopeButton>
  ) : automatic &&
    roots?.length &&
    !showsEveryBranch(historyScope, snapshot.refTargets) ? (
    <ScopeButton onClick={() => toggleRef(allBranches)}>
      Show all branches
    </ScopeButton>
  ) : null;
  const unsynced = useUnsyncedCommits(history, snapshot.refTargets);

  const [previewing, setPreviewing] = useState(false);
  const commands = useCommitActions({
    history,
    scope: scopeQuery,
    cherryPick,
    merge,
    rebase: {
      actionFor: (oid) => highlighted(rebase.actionFor(oid), setPreviewing),
      fromHere: (oid) => highlighted(rebase.fromHere(oid), setPreviewing),
    },
    rewrite,
    reset,
    compare,
    shownDetails,
    onOpenDetails,
    onOpenChanges,
    refNames: (oid) =>
      (labelsByOid.get(oid) ?? [])
        .filter(({ type }) => type !== "head")
        .map(({ name }) => name),
  });
  const moving = new Set(
    previewing && menuOid !== undefined ? rebase.moving(menuOid) : [],
  );
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    if (isContextMenuKey(event)) {
      const oid = menuCommitOid();
      if (oid === undefined && navigation.selection.activeOid === undefined)
        return;
      event.preventDefault();
      if (oid === undefined) return focusSelection();
      openContextMenuAt(document.getElementById(commitRowId(oid)));
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest("button, input, select, textarea, [role=dialog]") !==
        null
    )
      return;
    const { activeOid } = navigation.selection;
    if (
      isShortcut("copySha", event) &&
      document.getSelection()?.isCollapsed !== false
    ) {
      const commits = navigation.isSelectingAll()
        ? everyCommit(total)
        : navigation.selected.count > 0
          ? navigation.selected
          : activeOid === undefined
            ? undefined
            : onlyCommit(activeOid);
      if (commits === undefined) return;
      event.preventDefault();
      void commands.copyShas(commits);
      return;
    }
    if (
      event.key === "Enter" &&
      !event.nativeEvent.isComposing &&
      activeOid !== undefined
    )
      runAction(commands.openDetails(activeOid));
    if (
      activeOid !== undefined &&
      !event.altKey &&
      (event.key === "ArrowLeft" ||
        (event.key === "ArrowRight" && merges.get(activeOid) !== "collapsed"))
    ) {
      const message = document
        .getElementById(commitRowId(activeOid))
        ?.querySelector("[data-commit-message]");
      if (
        message != null &&
        scrollSideways(message, event.key === "ArrowLeft" ? -1 : 1)
      ) {
        event.preventDefault();
        return;
      }
    }
    if (
      event.key === "ArrowUp" &&
      !event.shiftKey &&
      !event.altKey &&
      navigation.selection.activeIndex === 0
    ) {
      event.preventDefault();
      changes.onEnter();
      return;
    }
    navigation.onKeyDown(event);
  };
  const handleRowClick = (event: MouseEvent<HTMLElement>) => {
    const farEdgeTarget =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-far-to]")?.dataset.farTo
        : undefined;
    if (farEdgeTarget !== undefined) {
      void navigateToOid(farEdgeTarget).catch(() => undefined);
      return;
    }
    const oid = eventCommitOid(event);
    if (oid === undefined) return;
    if (eventTargetMatches(event, "[data-merge-toggle]")) {
      toggleMerge(oid, merges.get(oid) !== "expanded");
      return;
    }
    navigation.onClick(oid, event);
    scrollRef.current?.focus();
  };
  const handleRowDoubleClick = (event: MouseEvent<HTMLElement>) => {
    const oid = eventCommitOid(event);
    if (oid === undefined || eventTargetMatches(event, "button")) return;
    runAction(commands.openDetails(oid));
  };
  const handleRowContextMenu = (event: MouseEvent<HTMLElement>) => {
    const oid = eventCommitOid(event);
    if (oid === undefined || resident.indexOf(oid) === undefined) return;
    setMenuOid(undefined);
    navigation.withSelection({
      oid,
      open: (selected, index) => {
        beginNavigation();
        setMenuOid(oid);
        merge.inspect(oid);
        rebase.inspect(oid);
        const inSelection = selected.has(oid, index);
        const commits = inSelection ? selected.oids : [oid];
        inspect(commits);
        navigation.select(oid, index, inSelection ? "activate" : "replace");
      },
    });
  };

  const failure =
    rows.failure ??
    (snapshot.status === "error" ? snapshot.failure : undefined);
  const paused = snapshot.synchronization === "paused";
  const loading =
    history === undefined ||
    scopeQuery === undefined ||
    rows.loading ||
    snapshot.status === "loading" ||
    (total === 0 &&
      snapshot.status === "ready" &&
      snapshot.synchronization === "syncing");
  const retry = () => {
    history?.synchronize();
    rows.retry();
  };
  return (
    <section
      aria-label="Commit graph"
      className="flex h-full min-h-0 flex-col bg-repository"
    >
      <GraphRefAppearance
        colors={colors.refs}
        currentBranch={checkedOut?.branch}
        operations={{ compare, merge, rebase, reset }}
        remoteProviders={remoteProviders}
      >
        {automatic || everyBranch ? null : (
          <HistoryScopeStrip
            onToggle={toggleRef}
            onReset={resetScope}
            removableRefKeys={historyScope.removableRefKeys}
            roots={roots ?? []}
            selections={historyScope.selections}
          />
        )}
        {changes.row((event) => {
          if (event.key !== "ArrowDown") return;
          event.preventDefault();
          changes.onLeave();
          navigation.first();
        }, scopeButton)}
        <CommitGraphVirtualWindow
          ref={viewportRef}
          scrollRef={scrollRef}
          total={total}
          start={start}
          oids={oids}
          activeIndex={
            activeCommitOid === undefined
              ? undefined
              : navigation.selection.activeIndex
          }
          onRange={onRange}
          onPageSize={setPageSize}
        >
          {({ viewport, totalHeight, flowStart, virtualRows }) => (
            <div className="relative min-h-0 flex-1">
              <CommitActionMenu
                actions={
                  menuOid === undefined
                    ? undefined
                    : commands.actionsFor(
                        menuOid,
                        navigation.selected.has(
                          menuOid,
                          menuOid === navigation.selection.activeOid
                            ? navigation.selection.activeIndex
                            : resident.indexOf(menuOid),
                        )
                          ? navigation.selected
                          : undefined,
                      )
                }
                tabIndex={0}
                restoreFocus={() => {
                  navigation.forgetMenu();
                  setMenuOid(undefined);
                  setPreviewing(false);
                  scrollRef.current?.focus();
                }}
              >
                <table
                  aria-activedescendant={
                    activeCommitOid === undefined
                      ? undefined
                      : commitRowId(activeCommitOid)
                  }
                  aria-busy={loading}
                  aria-label="Commit history"
                  aria-multiselectable="true"
                  aria-colcount={5}
                  aria-rowcount={total + 1}
                  className="group/history @container/graph absolute inset-0 block h-full w-full overflow-auto has-[[aria-selected=true]]:outline-none focus-visible:outline-2 focus-visible:outline-primary/70 focus-visible:outline-offset-[-2px]"
                  onKeyDown={handleKeyDown}
                  onMouseDown={(event) => {
                    if (event.shiftKey) event.preventDefault();
                  }}
                  onClick={handleRowClick}
                  onContextMenu={handleRowContextMenu}
                  onDoubleClick={handleRowDoubleClick}
                  onContextMenuCapture={(event) => {
                    if (
                      !(event.target instanceof Element) ||
                      event.target.closest("tr[aria-rowindex]") === null
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                  ref={scrollRef}
                  role="grid"
                  style={
                    {
                      contain: "layout paint",
                      overflowAnchor: "none",
                      "--graph-row-background": "var(--repository)",
                    } as CSSProperties
                  }
                  tabIndex={0}
                >
                  <thead className="sticky top-0 block h-0">
                    <tr className="sr-only">
                      <th colSpan={2}>Commit</th>
                      <th>Author</th>
                      <th>SHA</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody
                    className={`relative block ${graphMetadataClassName}`}
                    style={{
                      height: totalHeight,
                      minWidth: graphMinimumWidth(gutterWidth),
                    }}
                  >
                    <CommitGraphCanvas
                      laneRows={laneRows}
                      offset={start}
                      virtualRows={virtualRows}
                      scrollRef={scrollRef}
                      viewportWidth={viewport.width}
                    />
                    <tr inert className="block" style={{ height: flowStart }} />
                    {virtualRows.map((virtualRow) => {
                      const row = windowRows[virtualRow.index];
                      if (row === undefined) return null;
                      const { commit } = row;
                      const merge = merges.get(commit.oid);
                      return (
                        <CommitGraphRow
                          key={virtualRow.key}
                          commit={commit}
                          labels={labelsByOid.get(commit.oid) ?? emptyRefLabels}
                          lane={row.lane}
                          rowIndex={start + virtualRow.index + 2}
                          start={virtualRow.start}
                          selected={
                            !changes.elsewhere &&
                            navigation.selected.has(
                              commit.oid,
                              start + virtualRow.index,
                            )
                          }
                          order={commands.preview.indexOf(commit.oid) + 1}
                          active={
                            !changes.elsewhere &&
                            navigation.selection.activeOid === commit.oid
                          }
                          current={commit.oid === checkedOut?.commit}
                          unsynced={unsynced.get(commit.oid)}
                          copied={
                            commands.copied?.has(
                              commit.oid,
                              start + virtualRow.index,
                            ) === true
                          }
                          merge={merge}
                          foldedCommits={
                            merge === "collapsed"
                              ? row.foldedCommits
                              : undefined
                          }
                          busy={
                            merge !== undefined &&
                            merge !== shownMerges.get(commit.oid) &&
                            failure === undefined
                          }
                          mark={
                            moving.has(commit.oid)
                              ? "moving"
                              : previewing && commit.oid === menuOid
                                ? "base"
                                : undefined
                          }
                        />
                      );
                    })}
                  </tbody>
                </table>
              </CommitActionMenu>
              <ScrollTopButton
                className="absolute top-0.5 right-4 z-30"
                region={scrollRef}
              />
              {loading && windowRows.length === 0 && failure === undefined ? (
                <CommitGraphLoading />
              ) : null}
              {failure !== undefined && windowRows.length === 0 ? (
                <CommitGraphFailure
                  error={describeHistoryFailure(failure)}
                  retry={retry}
                />
              ) : null}
              {paused && history !== undefined ? (
                <CommitGraphPaused history={history} />
              ) : null}
              {!loading && !paused && failure === undefined && total === 0 ? (
                <div
                  aria-label="Empty commit history"
                  className="pointer-events-none absolute inset-0 grid place-items-center text-body text-muted-foreground"
                  role="status"
                >
                  No commits
                </div>
              ) : null}
            </div>
          )}
        </CommitGraphVirtualWindow>
      </GraphRefAppearance>
      <span className="sr-only" role="status">
        {commands.copied === undefined
          ? ""
          : `Copied ${commands.copied.count === 1 ? "SHA" : `${commands.copied.count.toLocaleString()} SHAs`}`}
      </span>
      {failure !== undefined && windowRows.length > 0 ? (
        <CommitGraphPageRetry
          error={describeHistoryFailure(failure)}
          retry={retry}
        />
      ) : null}
      {failure === undefined && snapshot.synchronization === "stale" ? (
        <Button
          className="self-start"
          onClick={retry}
          size="sm"
          variant="ghost"
        >
          Refresh history
        </Button>
      ) : null}
    </section>
  );
}

function showsEveryBranch(
  { roots = [] }: CommitGraphScope,
  refs: readonly RepositoryHistoryRefTarget[],
) {
  const shown = new Set(roots.map(({ oid }) => oid));
  return (
    !roots.some(({ type }) => type === "head") &&
    refs.every(
      ({ oid, type }) =>
        (type !== "branch" && type !== "remote-branch") || shown.has(oid),
    )
  );
}

function useUnsyncedCommits(
  history: RepositoryHistory | undefined,
  refs: readonly RepositoryHistoryRefTarget[],
): ReadonlyMap<string, Unsynced> {
  const head = useActiveHead();
  const upstream = useScopedRepositoryRefs().refs?.branches.find(
    ({ name }) => name === head?.branch,
  )?.upstream;
  const remote = refs.find(
    ({ name, type }) => type === "remote-branch" && name === upstream?.name,
  )?.oid;
  const local = head?.commit;
  const ahead = Boolean(upstream?.ahead);
  const behind = Boolean(upstream?.behind);
  const [unsynced, setUnsynced] = useState(noUnsynced);
  const progress = useHistoryProgress(history);
  useEffect(() => {
    if (
      history === undefined ||
      progress === undefined ||
      local === undefined ||
      remote === undefined ||
      !(ahead || behind)
    )
      return;
    const controller = new AbortController();
    const range = async (wanted: boolean, head: string, onto: string) =>
      wanted
        ? ((await history.ask({ _tag: "Range", head, onto }, controller.signal))
            ?.moving ?? [])
        : [];
    Promise.all([range(ahead, local, remote), range(behind, remote, local)])
      .then(([outgoing, incoming]) => {
        if (controller.signal.aborted) return;
        setUnsynced(
          new Map([
            ...outgoing.map((oid) => [oid, "not pushed"] as const),
            ...incoming.map((oid) => [oid, "not pulled"] as const),
          ]),
        );
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      setUnsynced(noUnsynced);
    };
  }, [history, progress, local, remote, ahead, behind]);
  return unsynced;
}

function everyCommit(total: number): SelectedCommits {
  return {
    count: total,
    oids: undefined,
    rows: { start: 0, end: total },
    has: () => true,
  };
}

function eventCommitOid(event: SyntheticEvent) {
  return event.target instanceof Element
    ? event.target.closest<HTMLElement>("tr[data-oid]")?.dataset.oid
    : undefined;
}

function eventTargetMatches(event: SyntheticEvent, selector: string) {
  return (
    event.target instanceof Element && event.target.closest(selector) !== null
  );
}

function highlighted<Id extends string>(
  action: Action<Id> | undefined,
  onHighlight: (highlighted: boolean) => void,
): Action<Id> | undefined {
  return (
    action && {
      ...action,
      onHighlight,
      ...(action.submenu === undefined
        ? {}
        : {
            submenu: {
              ...action.submenu,
              actions: action.submenu.actions.map((choice) => ({
                ...choice,
                onHighlight,
              })),
            },
          }),
    }
  );
}

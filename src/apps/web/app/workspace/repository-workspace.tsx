import type { JSX } from "react";
import {
  ScreensLayout,
  useBranchesPanel,
} from "#web/app/workspace/screens-layout.tsx";
import { TopBar } from "#web/app/workspace/top-bar.tsx";
import { useCommitInspection } from "#web/app/workspace/use-commit-inspection.ts";
import {
  useFirstCommitScreen,
  useScreens,
} from "#web/app/workspace/use-screens.ts";
import { useWorkspaceCommands } from "#web/app/workspace/workspace-commands.tsx";
import { BranchesSidebar } from "#web/features/branches-sidebar/branches-sidebar.tsx";
import { useCherryPick } from "#web/features/cherry-pick/cherry-pick-menu.tsx";
import { useCommitActions } from "#web/features/commit-graph/commit-actions.tsx";
import { CommitGraph } from "#web/features/commit-graph/commit-graph.tsx";
import {
  allBranches,
  automaticHistoryScope,
  type HistorySelection,
  historyRefKey,
} from "#web/features/commit-graph/scope/history-scope.ts";
import { useHistoryScope } from "#web/features/commit-graph/scope/use-history-scope.ts";
import { commitInputOid } from "#web/features/commit-inspection/commit-input.ts";
import { useCompareActions } from "#web/features/comparison/comparison.ts";
import { useMergeActions } from "#web/features/merge/merge-actions.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { OperationRecoveryNotice } from "#web/features/operation-recovery/operation-recovery-toast.tsx";
import { OperationBadge } from "#web/features/operation-recovery/operation-status.tsx";
import {
  CurrentPullRequest,
  usePullRequests,
} from "#web/features/pull-requests/pull-requests.tsx";
import {
  ReplacePlanConfirmation,
  useOpenPlan,
} from "#web/features/rebase/open-plan.tsx";
import { useRebaseActions } from "#web/features/rebase/rebase-actions.ts";
import {
  RewordCommit,
  useRewriteCommits,
} from "#web/features/rebase/rewrite-commits.tsx";
import {
  activeHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { RemoteSync } from "#web/features/remote-sync/remote-sync.tsx";
import { RepositoryFolder } from "#web/features/repository-catalog/repository-folder.tsx";
import { useRepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import {
  ResetConfirmation,
  useResetActions,
} from "#web/features/reset/reset-actions.tsx";
import {
  TerminalSplit,
  TerminalToggle,
} from "#web/features/terminal/terminal-panel.tsx";
import { useTerminals } from "#web/features/terminal/use-terminals.ts";
import { useUncommittedChanges } from "#web/features/working-changes/hooks/use-working-changes.ts";
import { LazyPanel } from "#web/features/workspace-panel/components/lazy-panel.tsx";
import type {
  CommitMenu,
  PanelLaunch,
} from "#web/features/workspace-panel/components/workspace-panel-launcher.tsx";
import { WorkspacePanel } from "#web/features/workspace-panel/workspace-panel.tsx";
import {
  blamePanel,
  commitInspectionPanel,
  comparePanel,
  fileHistoryPanel,
  rebasePanel,
  reflogPanel,
} from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { WorktreeSwitcher } from "#web/features/worktrees/worktree-switcher.tsx";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import {
  type RepositoryScope,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

const noRefKeys: ReadonlySet<string> = new Set();

export function RepositoryWorkspace({
  onRemoved,
  repositoryName,
}: {
  readonly onRemoved: (repositoryId: string) => void;
  readonly repositoryName: string;
}): JSX.Element | null {
  const scope = useRepositoryScope();
  const { environmentId } = useEnvironment();
  if (scope === undefined || environmentId === undefined) return null;
  return (
    <RepositoryFolder
      key={JSON.stringify([
        environmentId,
        scope.repositoryId,
        scope.logicalRepositoryId,
      ])}
      onRemoved={() => onRemoved(scope.repositoryId)}
      repositoryId={scope.repositoryId}
    >
      <RepositoryPanel
        environmentId={environmentId}
        repositoryName={repositoryName}
        scope={scope}
      />
    </RepositoryFolder>
  );
}

function RepositoryPanel({
  environmentId,
  repositoryName,
  scope,
}: {
  readonly environmentId: string;
  readonly repositoryName: string;
  readonly scope: RepositoryScope;
}) {
  const { repositoryId, logicalRepositoryId, worktreePath } = scope;
  return (
    <WorkspacePanel.Provider
      scope={{ environmentId, repositoryId, logicalRepositoryId, worktreePath }}
    >
      <Workspace
        environmentId={environmentId}
        repositoryName={repositoryName}
        scope={scope}
      />
    </WorkspacePanel.Provider>
  );
}

function Workspace({
  environmentId,
  repositoryName,
  scope,
}: {
  readonly environmentId: string;
  readonly repositoryName: string;
  readonly scope: RepositoryScope;
}) {
  const { worktreePath } = scope;
  const uncommitted = useUncommittedChanges();
  const history = useRepositoryHistory({
    environmentId,
    repositoryId: scope.repositoryId,
    logicalRepositoryId: scope.logicalRepositoryId,
  });
  const merge = useMergeActions(history);
  const { dispatch, state: panelState } = useWorkspacePanel();
  const terminals = useTerminals(environmentId, scope);
  const rebasePlan = useOpenPlan();
  const rebase = useRebaseActions(history, rebasePlan.open);
  const cherryPick = useCherryPick(history);
  const rewrite = useRewriteCommits(history, rebasePlan.open);
  const reset = useResetActions(history);
  const pullRequests = usePullRequests();
  const repositoryRefs = useScopedRepositoryRefs();
  const { refs } = repositoryRefs;
  const historyScope = useHistoryScope(environmentId, scope, repositoryRefs);
  const showReflog = (name: string) =>
    dispatch({
      type: "open",
      kind: "reflog",
      input: { _tag: "LocalBranch", name },
    });
  const openStash = (oid: string) =>
    dispatch({
      type: "open",
      kind: "stash",
      input: { _tag: "Stash", oid },
      focus: false,
    });
  const openChanges = () => dispatch({ type: "open", kind: "changes" });
  const closeRebasePlan = () => dispatch({ type: "close", tab: "rebase" });
  const compare = useCompareActions(history, (input) =>
    dispatch({ type: "open", kind: "compare", input }),
  );
  const resolved = historyScope.resolvedScope;
  const {
    graphRef,
    open: openDetails,
    openInGraph: openCommit,
    openMatch,
    select: selectCommit,
  } = useCommitInspection(scope.connected);
  const newUi = useNewUi();
  const screens = useScreens(history);
  useFirstCommitScreen(refs && activeHead(refs, worktreePath)?.commit);
  const sidebar = useBranchesPanel();
  useWorkspaceCommands({
    enabled: newUi,
    committing: screens.screen === "changes",
    reset,
    showAllBranches: resolved?.selectedRefKeys.has(historyRefKey(allBranches))
      ? undefined
      : () => toggleHistoryRef(allBranches),
    showCurrentBranch:
      historyScope.reset &&
      (() => {
        screens.showCommits();
        historyScope.reset?.();
      }),
  });
  const followCommit = (oid: string) => {
    if (newUi) screens.keepTab(oid);
    graphRef.current?.followOid(oid);
  };
  const showTip = (oid: string, how: "opened" | "followed") => {
    if (newUi && (screens.screen !== "commits" || screens.tab === "stash")) {
      if (how === "followed" && screens.screen !== "commits") return;
      screens.showCommits();
    }
    if (newUi) screens.keepTab(oid);
    void graphRef.current
      ?.navigateToOid(oid, undefined, { keepFocus: true })
      .catch(() => undefined);
  };
  const toggleHistoryRef = (target: HistorySelection) => {
    if (newUi) screens.showCommits();
    historyScope.toggleRef(target);
  };
  const lockedTab = rebase.submittingPlan ? "rebase" : undefined;
  const branches = (
    <BranchesSidebar
      history={history}
      merge={merge}
      pullRequests={pullRequests}
      rebase={rebase}
      reset={reset}
      compare={compare}
      onBranchRenamed={historyScope.renameBranch}
      onShowReflog={showReflog}
      onOpenCommit={openDetails}
      onOpenStash={openStash}
      stashShown={!newUi || screens.tab === "stash"}
      onShowTip={showTip}
      onToggleHistoryRef={toggleHistoryRef}
      removableHistoryRefKeys={resolved?.removableRefKeys ?? noRefKeys}
      selectedHistoryRefKeys={resolved?.selectedRefKeys ?? noRefKeys}
    />
  );
  const contents = {
    commit: (
      <LazyPanel>
        <commitInspectionPanel.Content onOpenCommit={openCommit} />
      </LazyPanel>
    ),
    history: (
      <LazyPanel>
        <fileHistoryPanel.Content
          onOpenDetails={openDetails}
          onSelectCommit={followCommit}
        />
      </LazyPanel>
    ),
    blame: (
      <LazyPanel>
        <blamePanel.Content
          onOpenDetails={openDetails}
          onSelectCommit={followCommit}
        />
      </LazyPanel>
    ),
    reflog: (
      <LazyPanel>
        <reflogPanel.Content
          reset={reset}
          onOpenDetails={openDetails}
          onSelectCommit={followCommit}
          onShowInGraph={async (oid) => {
            if (newUi) screens.keepTab(oid);
            dispatch({ type: "expand", expanded: false });
            await graphRef.current?.navigateToOid(oid);
          }}
        />
      </LazyPanel>
    ),
    compare: (
      <LazyPanel>
        <comparePanel.Content
          history={history}
          onOpenDetails={openDetails}
          onSelectCommit={followCommit}
        />
      </LazyPanel>
    ),
    rebase: (
      <LazyPanel>
        <rebasePanel.Content history={history} onClose={closeRebasePlan} />
      </LazyPanel>
    ),
  };
  const launch: PanelLaunch = () => {
    const oid = graphRef.current?.activeOid();
    if (oid === undefined) return {};
    const comparing = compare.actionFor(oid);
    return {
      commit: { enabled: true, run: () => openDetails(oid) },
      ...(comparing && {
        compare: { ...comparing, detail: oid.slice(0, 8) },
      }),
    };
  };
  const shownCommit = commitInputOid(panelState.inputs?.commit);
  const commitActions = useCommitActions({
    history,
    scope: undefined,
    cherryPick,
    merge,
    rebase,
    rewrite,
    reset,
    compare,
    shownDetails: shownCommit,
    onOpenDetails: openDetails,
    onOpenChanges: openChanges,
    refNames: (oid) =>
      [...(refs?.branches ?? []), ...(refs?.tags ?? [])]
        .filter(({ target }) => target === oid)
        .map(({ name }) => name),
  });
  const commitMenu: CommitMenu | undefined =
    shownCommit === undefined
      ? undefined
      : {
          open: () => {
            merge.inspect(shownCommit);
            rebase.inspect(shownCommit);
            graphRef.current?.inspect([shownCommit]);
          },
          actions: () => commitActions.actionsFor(shownCommit),
        };
  const graphProps = {
    ref: graphRef,
    merge,
    rebase,
    reset,
    compare,
    cherryPick,
    rewrite,
    shownDetails:
      panelState.open && panelState.active === "commit"
        ? shownCommit
        : undefined,
    onOpenDetails: openDetails,
    onOpenMatch: openMatch,
    onOpenChanges: openChanges,
    onActiveCommitChange: newUi ? screens.select : selectCommit,
    remoteProviders: refs?.remoteProviders,
    historyScope: {
      identity: {
        environmentId,
        repositoryId: scope.logicalRepositoryId,
      },
      roots: resolved?.roots,
      scope: resolved?.scope ?? automaticHistoryScope,
      removableRefKeys: resolved?.removableRefKeys ?? noRefKeys,
      selections: resolved?.selections ?? [],
      toggleRef: historyScope.toggleRef,
      reveal: historyScope.reveal,
      reset: historyScope.reset,
    },
    history,
    repositoryName,
  };
  const layout = newUi ? (
    <RemoteSync>
      {(sync) => (
        <ScreensLayout
          screens={screens}
          sidebar={sidebar}
          topBar={(bar) => (
            <TopBar
              {...bar}
              graphRef={graphRef}
              history={history}
              onOpenMatch={openMatch}
              onClearSearch={() => historyScope.reveal(undefined)}
              compare={compare}
              merge={merge}
              rebase={rebase}
              pullRequests={pullRequests}
              repositoryName={repositoryName}
              scope={scope}
              screens={screens}
              sidebar={sidebar}
              sync={sync}
              terminals={terminals}
            />
          )}
          branches={branches}
          focusGraph={() => graphRef.current?.focusSelection()}
          graph={(changes) => (
            <CommitGraph
              {...graphProps}
              changes={changes}
              titleActions={null}
              toolbarActions={null}
              toolbarInset={false}
            />
          )}
          panel={{
            contents,
            lockedTab,
            launch,
            ...(commitMenu && { commitMenu }),
          }}
          terminals={terminals}
        />
      )}
    </RemoteSync>
  ) : (
    <>
      <RemoteSync>
        {(syncActions) => (
          <WorkspacePanel.Group>
            <WorkspacePanel.Sidebar>{branches}</WorkspacePanel.Sidebar>
            <WorkspacePanel.Main>
              {(visible) => (
                <TerminalSplit terminals={terminals}>
                  <main
                    aria-label="Repository workspace"
                    className="h-full rounded-none bg-repository"
                  >
                    <CommitGraph
                      {...graphProps}
                      titleActions={
                        <>
                          <WorktreeSwitcher />
                          {visible && <OperationBadge />}
                          <CurrentPullRequest pullRequests={pullRequests} />
                        </>
                      }
                      toolbarActions={syncActions}
                      toolbarInset={!panelState.open}
                    />
                  </main>
                </TerminalSplit>
              )}
            </WorkspacePanel.Main>
            <WorkspacePanel.Pane
              status={panelState.expanded && <OperationBadge />}
              lockedTab={lockedTab}
              uncommitted={uncommitted !== undefined}
              contents={contents}
              launch={launch}
            />
          </WorkspacePanel.Group>
        )}
      </RemoteSync>
      <WorkspacePanel.Controls uncommitted={uncommitted !== undefined}>
        <TerminalToggle terminals={terminals} />
      </WorkspacePanel.Controls>
    </>
  );
  return (
    <>
      <OperationRecoveryNotice
        key={worktreePath}
        repositoryName={repositoryName}
      />
      <ResetConfirmation reset={reset} />
      <ReplacePlanConfirmation plan={rebasePlan} />
      <RewordCommit rewrite={rewrite} />
      {layout}
    </>
  );
}

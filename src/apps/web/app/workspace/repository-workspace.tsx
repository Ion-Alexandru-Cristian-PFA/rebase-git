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
import { OperationRecoveryNotice } from "#web/features/operation-recovery/operation-recovery-toast.tsx";
import { usePullRequests } from "#web/features/pull-requests/pull-requests.tsx";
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
import { useTerminals } from "#web/features/terminal/use-terminals.ts";
import type { CommitMenu } from "#web/features/workspace-panel/components/commit-actions-menu.tsx";
import { LazyPanel } from "#web/features/workspace-panel/components/lazy-panel.tsx";
import {
  blamePanel,
  commitInspectionPanel,
  comparePanel,
  fileHistoryPanel,
  rebasePanel,
  reflogPanel,
} from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import {
  useWorkspacePanel,
  WorkspacePanelProvider,
} from "#web/features/workspace-panel/workspace-panel-provider.tsx";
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
    <WorkspacePanelProvider
      scope={{ environmentId, repositoryId, logicalRepositoryId, worktreePath }}
    >
      <Workspace
        environmentId={environmentId}
        repositoryName={repositoryName}
        scope={scope}
      />
    </WorkspacePanelProvider>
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
  } = useCommitInspection();
  const screens = useScreens(history);
  useFirstCommitScreen(refs && activeHead(refs, worktreePath)?.commit);
  const sidebar = useBranchesPanel();
  useWorkspaceCommands({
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
    screens.keepTab(oid);
    graphRef.current?.followOid(oid);
  };
  const showTip = (oid: string, how: "opened" | "followed") => {
    if (screens.screen !== "commits" || screens.tab === "stash") {
      if (how === "followed" && screens.screen !== "commits") return;
      screens.showCommits();
    }
    screens.keepTab(oid);
    void graphRef.current
      ?.navigateToOid(oid, undefined, { keepFocus: true })
      .catch(() => undefined);
  };
  const toggleHistoryRef = (target: HistorySelection) => {
    screens.showCommits();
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
      stashShown={screens.tab === "stash"}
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
            screens.keepTab(oid);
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
    onOpenChanges: openChanges,
    onActiveCommitChange: screens.select,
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
  };
  return (
    <>
      <OperationRecoveryNotice
        key={worktreePath}
        repositoryName={repositoryName}
      />
      <ResetConfirmation reset={reset} />
      <ReplacePlanConfirmation plan={rebasePlan} />
      <RewordCommit rewrite={rewrite} />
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
              <CommitGraph {...graphProps} changes={changes} />
            )}
            panel={{
              contents,
              lockedTab,
              ...(commitMenu && { commitMenu }),
            }}
            terminals={terminals}
          />
        )}
      </RemoteSync>
    </>
  );
}

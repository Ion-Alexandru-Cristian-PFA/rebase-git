import type { ReactNode, RefObject } from "react";
import {
  type BranchesPanel,
  BranchesToggle,
} from "#web/app/workspace/screens-layout.tsx";
import type { Screens } from "#web/app/workspace/use-screens.ts";
import { BranchPicker } from "#web/features/branch-picker/branch-picker.tsx";
import type { CommitGraphHandle } from "#web/features/commit-graph/commit-graph.tsx";
import type { CommitMatch } from "#web/features/commit-inspection/commit-input.ts";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import { RepositoryHistorySearchControls } from "#web/features/history-search/repository-history-search-controls.tsx";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import { OperationChip } from "#web/features/operation-recovery/operation-chip.tsx";
import { OperationBadge } from "#web/features/operation-recovery/operation-status.tsx";
import {
  CurrentPullRequest,
  type PullRequests,
} from "#web/features/pull-requests/pull-requests.tsx";
import type { RebaseActions } from "#web/features/rebase/rebase-actions.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { TerminalToggle } from "#web/features/terminal/terminal-panel.tsx";
import type { Terminals } from "#web/features/terminal/use-terminals.ts";
import { WorktreeSwitcher } from "#web/features/worktrees/worktree-switcher.tsx";
import type { RepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useStore } from "#web/platform/store/use-store.ts";

interface HistorySearchProps {
  readonly graphRef: RefObject<CommitGraphHandle | null>;
  readonly scope: RepositoryScope;
  readonly screens: Screens;
  readonly onOpenMatch: (oid: string, match: CommitMatch) => void;
  readonly onClearSearch: () => void;
  readonly focusScreen: () => void;
}

export function TopBar({
  compare,
  history,
  merge,
  pullRequests,
  rebase,
  detailsToggle,
  repositoryName,
  sidebar,
  sync,
  terminals,
  ...search
}: HistorySearchProps & {
  readonly compare: CompareActions;
  readonly detailsToggle: ReactNode;
  readonly history: RepositoryHistory | undefined;
  readonly merge: MergeActions;
  readonly pullRequests: PullRequests;
  readonly rebase: RebaseActions;
  readonly repositoryName: string;
  readonly sidebar: BranchesPanel;
  readonly sync: ReactNode;
  readonly terminals: Terminals;
}) {
  const { scope, screens } = search;
  return (
    <header
      tabIndex={-1}
      className="flex min-h-12 shrink-0 items-center gap-2 border-border border-b bg-sidebar px-2 outline-none @max-[44rem]/workspace:flex-wrap @max-[44rem]/workspace:py-1"
    >
      <BranchesToggle sidebar={sidebar} />
      <BranchPicker
        history={history}
        merge={merge}
        rebase={rebase}
        compare={compare}
        minWidth={`${sidebar.width - 3.25}rem`}
        repositoryName={repositoryName}
      />
      <WorktreeSwitcher />
      <CurrentPullRequest pullRequests={pullRequests} />
      <OperationBadge />
      <span className="flex-1" />
      <OperationChip
        changesVisible={screens.screen === "changes"}
        onOpen={screens.showChanges}
        scope={{
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
        }}
      >
        {sync}
      </OperationChip>
      <div className="flex w-64 min-w-32 shrink justify-end">
        {history === undefined ? null : (
          <HistorySearch {...search} history={history} />
        )}
      </div>
      <TerminalToggle terminals={terminals} />
      {detailsToggle}
    </header>
  );
}

function HistorySearch({
  graphRef,
  history,
  scope,
  screens,
  onOpenMatch,
  onClearSearch,
  focusScreen,
}: HistorySearchProps & { readonly history: RepositoryHistory }) {
  const snapshot = useStore(history);
  return (
    <RepositoryHistorySearchControls
      history={history}
      snapshot={snapshot}
      onNavigate={async (oid, signal, { keepFocus, match }) => {
        screens.showCommits();
        await graphRef.current?.navigateToOid(oid, signal, { keepFocus });
        if (match !== undefined) onOpenMatch(oid, match);
      }}
      onClear={onClearSearch}
      onLeave={focusScreen}
      offline={!scope.connected}
    />
  );
}

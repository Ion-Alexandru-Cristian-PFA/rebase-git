import type { ReactNode, RefObject } from "react";
import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import {
  type BranchesPanel,
  BranchesToggle,
} from "#web/app/workspace/screens-layout.tsx";
import type { Screens } from "#web/app/workspace/use-screens.ts";
import { BranchPicker } from "#web/features/branch-picker/branch-picker.tsx";
import type { CommitGraphHandle } from "#web/features/commit-graph/commit-graph.tsx";
import type { CodeMatchTarget } from "#web/features/commit-inspection/commit-input.ts";
import { RepositoryHistorySearchControls } from "#web/features/history-search/repository-history-search-controls.tsx";
import { OperationChip } from "#web/features/operation-recovery/operation-chip.tsx";
import { OperationBadge } from "#web/features/operation-recovery/operation-status.tsx";
import {
  CurrentPullRequest,
  type PullRequests,
} from "#web/features/pull-requests/pull-requests.tsx";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { TerminalToggle } from "#web/features/terminal/terminal-panel.tsx";
import type { Terminals } from "#web/features/terminal/use-terminals.ts";
import { WorktreeSwitcher } from "#web/features/worktrees/worktree-switcher.tsx";
import type { RepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useStore } from "#web/platform/store/use-store.ts";

interface HistorySearchProps {
  readonly graphRef: RefObject<CommitGraphHandle | null>;
  readonly roots: readonly RepositoryHistoryRefTarget[] | undefined;
  readonly scope: RepositoryScope;
  readonly screens: Screens;
  readonly onOpenCodeMatch: (oid: string, match: CodeMatchTarget) => void;
}

export function TopBar({
  history,
  pullRequests,
  repositoryName,
  sidebar,
  sync,
  terminals,
  ...search
}: HistorySearchProps & {
  readonly history: RepositoryHistory | undefined;
  readonly pullRequests: PullRequests;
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
        minWidth={`${sidebar.width - 3.25}rem`}
        repositoryName={repositoryName}
      />
      <WorktreeSwitcher />
      <OperationChip
        onOpen={screens.showChanges}
        scope={{
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
        }}
      >
        {sync}
      </OperationChip>
      <CurrentPullRequest pullRequests={pullRequests} />
      <OperationBadge />
      <div className="flex min-w-32 flex-1 justify-end">
        {history === undefined ? null : (
          <HistorySearch {...search} history={history} />
        )}
      </div>
      <TerminalToggle terminals={terminals} />
    </header>
  );
}

function HistorySearch({
  graphRef,
  history,
  roots,
  scope,
  screens,
  onOpenCodeMatch,
}: HistorySearchProps & { readonly history: RepositoryHistory }) {
  const snapshot = useStore(history);
  return (
    <RepositoryHistorySearchControls
      history={history}
      snapshot={snapshot}
      onNavigate={async (oid, signal, options) => {
        screens.showCommits();
        await graphRef.current?.navigateToOid(oid, signal, options);
      }}
      code={{
        roots: [...new Set((roots ?? []).map((root) => root.oid))],
        open: async (oid, match, signal) => {
          screens.showCommits();
          await graphRef.current?.navigateToOid(oid, signal, {
            follow: true,
          });
          onOpenCodeMatch(oid, match);
        },
      }}
      offline={!scope.connected}
    />
  );
}

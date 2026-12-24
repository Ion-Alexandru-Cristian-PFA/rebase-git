import type { ReactElement } from "react";
import type { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import {
  type Action,
  ActionMenuItems,
  submenu,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import type { CherryPick } from "#web/features/cherry-pick/cherry-pick-menu.tsx";
import { useBriefFeedback } from "#web/features/clipboard/copy-pill.tsx";
import { writeClipboardText } from "#web/features/clipboard/write-clipboard-text.ts";
import type { SelectedCommits } from "#web/features/commit-graph/commit-graph-selection.ts";
import {
  newestFirst,
  useRevertActions,
} from "#web/features/commit-graph/revert-actions.tsx";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import {
  type ErrorToast,
  useErrorToast,
} from "#web/features/notifications/notifications.tsx";
import { useOperationInProgress } from "#web/features/operation-recovery/use-operation.ts";
import type { RebaseActions } from "#web/features/rebase/rebase-actions.ts";
import type { RewriteCommits } from "#web/features/rebase/rewrite-commits.tsx";
import {
  checkoutCommitAction,
  createRefActions,
} from "#web/features/refs/ref-actions.ts";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

interface CommitAccess {
  readonly connected: boolean;
  readonly readable: boolean;
}

interface CommitActionHandlers {
  readonly openDetails: (oid: string) => void;
  readonly checkout: Action | undefined;
  readonly compare: Action | undefined;
  readonly cherryPick: Action | undefined;
  readonly merge: Action | undefined;
  readonly rebase: Action | undefined;
  readonly revert: Action | undefined;
  readonly rewrite: readonly Action[];
  readonly reset: Action | undefined;
  readonly create: readonly Action[];
  readonly refNames: readonly string[];
  readonly count: number;
  readonly copyShas: () => void;
  readonly readCommit: (oid: string) => Promise<RepositoryCommit | undefined>;
  readonly writeClipboard: (text: string) => Promise<void>;
  readonly errorToast: ErrorToast;
}

export function useCommitActions({
  history,
  scope: historyScope,
  cherryPick,
  merge,
  rebase,
  rewrite,
  reset,
  compare,
  onOpenDetails,
  onOpenChanges,
  refNames,
}: {
  readonly history: Pick<RepositoryHistory, "ask"> | undefined;
  readonly scope: HistoryScopeQuery | undefined;
  readonly cherryPick: Pick<CherryPick, "action" | "plan" | "staged">;
  readonly merge: Pick<MergeActions, "actionFor">;
  readonly rebase: Pick<RebaseActions, "actionFor">;
  readonly rewrite: Pick<RewriteCommits, "actions">;
  readonly reset: Pick<ResetActions, "actionFor">;
  readonly compare: CompareActions;
  readonly onOpenDetails: (oid: string) => void;
  readonly onOpenChanges: () => void;
  readonly refNames: (oid: string) => readonly string[];
}) {
  const scope = useRepositoryScope();
  const errorToast = useErrorToast();
  const head = useActiveHead();
  const checkoutBlocked = useOperationInProgress();
  const [copied, setCopied] = useBriefFeedback<SelectedCommits>();
  const access = {
    connected: scope?.connected ?? false,
    readable: scope?.readable ?? false,
    writable: scope?.writable ?? false,
  };
  const revert = useRevertActions(
    history,
    historyScope,
    cherryPick,
    errorToast,
    onOpenChanges,
  );
  const copyShas = async (commits: SelectedCommits) => {
    try {
      const oids =
        commits.oids !== undefined
          ? await newestFirst(history, historyScope, commits.oids)
          : history === undefined ||
              historyScope === undefined ||
              commits.rows === undefined
            ? []
            : await history.ask({
                _tag: "Oids",
                scope: historyScope,
                ...commits.rows,
              });
      if (oids.length === 0) return;
      await writeClipboardText(oids.join("\n"));
      setCopied(commits);
    } catch {
      errorToast.show("copySha");
    }
  };
  const actionsFor = (
    oid: string,
    selected: SelectedCommits = onlyCommit(oid),
  ): readonly Action[] => [
    ...commitActions(oid, access, {
      openDetails: onOpenDetails,
      checkout:
        !access.writable || head === undefined || head.commit === oid
          ? undefined
          : checkoutCommitAction(oid, access.connected, checkoutBlocked),
      compare:
        selected.oids?.length === 2
          ? compare.pairFor(selected.oids)
          : compare.actionFor(oid),
      cherryPick: cherryPick.action(selected.count),
      merge: merge.actionFor(oid),
      rebase: rebase.actionFor(oid),
      revert: revert.actionFor(selected),
      rewrite: rewrite.actions(),
      reset: reset.actionFor(oid),
      create: createRefActions(oid, access),
      refNames: refNames(oid),
      count: selected.count,
      copyShas: () => void copyShas(selected),
      readCommit: async (commit) =>
        (await history?.ask({ _tag: "Commits", oids: [commit] }))?.[0],
      writeClipboard: writeClipboardText,
      errorToast,
    }),
  ];
  return { actionsFor, copied, copyShas, preview: revert.preview };
}

export function onlyCommit(oid: string): SelectedCommits {
  return { count: 1, oids: [oid], has: (candidate) => candidate === oid };
}

function commitActions(
  oid: string,
  { connected, readable }: CommitAccess,
  {
    openDetails,
    checkout,
    compare,
    cherryPick,
    merge,
    rebase,
    revert,
    rewrite,
    reset,
    create,
    refNames,
    count,
    copyShas,
    readCommit,
    writeClipboard,
    errorToast,
  }: CommitActionHandlers,
): readonly Action[] {
  const copySubject = async () => {
    try {
      const commit = await readCommit(oid);
      if (commit === undefined)
        errorToast.show("copySubject", "Commit metadata is not available yet.");
      else await writeClipboard(commit.subject);
    } catch {
      errorToast.show("copySubject");
    }
  };
  return [
    {
      id: "openDetails",
      label: "Open details",
      keys: shortcutKeys("openDetails"),
      enabled: connected && readable,
      run: () => openDetails(oid),
    },
    ...(checkout === undefined ? [] : [checkout]),
    ...(compare === undefined ? [] : [compare]),
    ...[cherryPick, merge, rebase, revert, ...rewrite, reset].filter(
      (action) => action !== undefined,
    ),
    ...create,
    submenu({ id: "copy", label: "Copy", group: "edit" }, [
      {
        id: "copySha",
        label: count === 1 ? "SHA" : `${count.toLocaleString()} SHAs`,
        keys: shortcutKeys("copySha"),
        enabled: true,
        run: copyShas,
      },
      {
        id: "copySubject",
        label: "Subject",
        enabled: true,
        run: () => void copySubject(),
      },
      ...[...new Set(refNames)].map((name) => ({
        id: `copyRef:${name}`,
        label: name,
        enabled: true,
        run: () =>
          void writeClipboard(name).catch(() => errorToast.show("copy")),
      })),
    ]),
  ];
}

export function CommitActionMenu({
  children,
  actions,
  restoreFocus,
  tabIndex = -1,
}: {
  readonly tabIndex?: number;
  readonly children: ReactElement;
  readonly actions: readonly Action[] | undefined;
  readonly restoreFocus: () => void;
}) {
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) restoreFocus();
      }}
    >
      <ContextMenuTrigger render={children} tabIndex={tabIndex} />
      <ContextMenuContent className="w-max min-w-50 max-w-md">
        {actions === undefined ? null : <ActionMenuItems actions={actions} />}
      </ContextMenuContent>
    </ContextMenu>
  );
}

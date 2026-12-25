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
  createRefMenu,
} from "#web/features/refs/ref-actions.ts";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function useCommitActions({
  history,
  scope: historyScope,
  cherryPick,
  merge,
  rebase,
  rewrite,
  reset,
  compare,
  shownDetails,
  onOpenDetails,
  onOpenChanges,
  refNames,
}: {
  readonly history: Pick<RepositoryHistory, "ask"> | undefined;
  readonly scope: HistoryScopeQuery | undefined;
  readonly cherryPick: Pick<CherryPick, "action" | "plan" | "staged">;
  readonly merge: Pick<MergeActions, "actionFor">;
  readonly rebase: Pick<RebaseActions, "actionFor" | "fromHere">;
  readonly rewrite: Pick<RewriteCommits, "actions">;
  readonly reset: Pick<ResetActions, "actionFor" | "undoCommitFor">;
  readonly compare: CompareActions;
  readonly shownDetails: string | undefined;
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
  const openDetails = (oid: string): Action => ({
    id: "openDetails",
    label: "Open details",
    keys: shortcutKeys("openDetails"),
    enabled: access.connected && access.readable,
    run: () => onOpenDetails(oid),
  });
  const actionsFor = (
    oid: string,
    selected: SelectedCommits = onlyCommit(oid),
  ): readonly Action[] =>
    selected.count > 1
      ? [
          selected.oids?.length === 2
            ? compare.pairFor(selected.oids)
            : undefined,
          cherryPick.action(selected.count),
          revert.actionFor(selected),
          ...directOrRewriteMenu(rewrite.actions()),
          {
            id: "copySha",
            label: "Copy SHAs",
            group: "edit" as const,
            keys: shortcutKeys("copySha"),
            enabled: true,
            run: () => void copyShas(selected),
          },
        ].filter((action) => action !== undefined)
      : [
          shownDetails === oid ? undefined : openDetails(oid),
          !access.writable || head === undefined || head.commit === oid
            ? undefined
            : checkoutCommitAction(oid, access.connected, checkoutBlocked),
          compare.actionFor(oid),
          reset.undoCommitFor(oid),
          cherryPick.action(1),
          merge.actionFor(oid),
          rebase.actionFor(oid),
          reset.actionFor(oid),
          revert.actionFor(selected),
          rewriteMenu([...rewrite.actions(), rebase.fromHere(oid)]),
          createRefMenu(oid, access),
          copyMenu({
            refNames: refNames(oid),
            copySha: () => void copyShas(selected),
            readCommit: async () =>
              (await history?.ask({ _tag: "Commits", oids: [oid] }))?.[0],
            errorToast,
          }),
        ].filter((action) => action !== undefined);
  return {
    actionsFor,
    openDetails,
    copied,
    copyShas,
    preview: revert.preview,
  };
}

export function onlyCommit(oid: string): SelectedCommits {
  return { count: 1, oids: [oid], has: (candidate) => candidate === oid };
}

function rewriteMenu(actions: readonly (Action | undefined)[]) {
  const choices = actions
    .filter((action) => action !== undefined)
    .sort(
      (left, right) => Number(left.danger ?? 0) - Number(right.danger ?? 0),
    );
  return choices.length === 0
    ? undefined
    : submenu({ id: "rewrite", label: "Rewrite", group: "operation" }, choices);
}

function directOrRewriteMenu(actions: readonly Action[]) {
  return actions.length === 1
    ? actions.map((action) => ({ ...action, group: "operation" as const }))
    : [rewriteMenu(actions)];
}

function copyMenu({
  refNames,
  copySha,
  readCommit,
  errorToast,
}: {
  readonly refNames: readonly string[];
  readonly copySha: () => void;
  readonly readCommit: () => Promise<RepositoryCommit | undefined>;
  readonly errorToast: ErrorToast;
}): Action {
  const copySubject = async () => {
    try {
      const commit = await readCommit();
      if (commit === undefined)
        errorToast.show("copySubject", "Commit metadata is not available yet.");
      else await writeClipboardText(commit.subject);
    } catch {
      errorToast.show("copySubject");
    }
  };
  return submenu({ id: "copy", label: "Copy", group: "edit" }, [
    {
      id: "copySha",
      label: "SHA",
      keys: shortcutKeys("copySha"),
      enabled: true,
      run: copySha,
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
        void writeClipboardText(name).catch(() => errorToast.show("copy")),
    })),
  ]);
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

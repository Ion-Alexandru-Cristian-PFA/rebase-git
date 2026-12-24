import { useRef, useState } from "react";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import { ResultItem } from "#web/features/cherry-pick/cherry-pick-items.tsx";
import type { CherryPick } from "#web/features/cherry-pick/cherry-pick-menu.tsx";
import type { SelectedCommits } from "#web/features/commit-graph/commit-graph-selection.ts";
import type { ErrorToast } from "#web/features/notifications/notifications.tsx";
import { useOperationStart } from "#web/features/operation-recovery/use-operation.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

const maximumReverted = 256;

export function useRevertActions(
  history: Pick<RepositoryHistory, "ask"> | undefined,
  scope: HistoryScopeQuery | undefined,
  { plan, staged }: Pick<CherryPick, "plan" | "staged">,
  errorToast: ErrorToast,
  onOpenChanges: () => void,
) {
  const repository = useRepositoryScope();
  const start = useOperationStart("Reverting…");
  const { head } = start;
  const [preview, setPreview] = useState<readonly string[]>([]);
  const highlight = useRef(0);
  const show = (commits: readonly string[]) => {
    const current = ++highlight.current;
    if (commits.length < 2) {
      setPreview([]);
      return;
    }
    void newestFirst(history, scope, commits).then(
      (ordered) => {
        if (current === highlight.current) setPreview(ordered);
      },
      () => undefined,
    );
  };
  const actionFor = ({
    count,
    oids: listed,
  }: Pick<SelectedCommits, "count" | "oids">): Action | undefined => {
    if (head === undefined || repository?.writable !== true) return undefined;
    const commits = listed ?? [];
    const run = (commit: boolean, mainline = count === 1 ? null : 1) =>
      void newestFirst(history, scope, commits)
        .then((ordered) =>
          start.run(
            {
              expectedHead: head.commit,
              operation: { _tag: "Revert", commits: ordered, mainline, commit },
            },
            plan?.commits[0]?.subject,
          ),
        )
        .then(
          (result) => {
            if (result._tag === "Ok" && result.value.outcome === "Staged")
              onOpenChanges();
            errorToast.failure("revert", result);
          },
          () => errorToast.show("revert"),
        );
    const reason =
      start.blocked ??
      (count > maximumReverted
        ? `${maximumReverted} commits at most`
        : undefined);
    const shared = {
      enabled: reason === undefined && start.canRun,
      ...(reason === undefined ? {} : { reason }),
      onHighlight: (on: boolean) => show(on ? commits : []),
      ...(count > 1 && plan !== undefined && plan.merges > 0
        ? { detail: "Merges keep their first parent" }
        : {}),
    };
    const parent = {
      id: "revert",
      label: count === 1 ? "Revert" : `Revert ${count} commits`,
      group: "operation",
    } as const;
    const stagedReason = staged ? "Staged changes" : undefined;
    if (count === 1 && plan?.merge !== undefined)
      return {
        ...parent,
        enabled: shared.enabled,
        ...(reason === undefined ? {} : { reason }),
        run: () => undefined,
        submenu: {
          actions: [],
          lead: (
            <>
              <ResultItem
                label="Commit"
                reason={undefined}
                plan={plan}
                repository={repository}
                run={(mainline) => run(true, mainline)}
              />
              <ResultItem
                label="Stage without committing"
                reason={stagedReason}
                plan={plan}
                repository={repository}
                run={(mainline) => run(false, mainline)}
              />
            </>
          ),
        },
      };
    return {
      ...submenu(parent, [
        {
          ...shared,
          id: "revert.commit",
          label: "Commit",
          run: () => run(true),
        },
        {
          ...shared,
          id: "revert.stage",
          label: "Stage without committing",
          ...(reason === undefined && stagedReason !== undefined
            ? { enabled: false, reason: stagedReason }
            : {}),
          run: () => run(false),
        },
      ]),
      onHighlight: shared.onHighlight,
    };
  };
  return { actionFor, preview };
}

export async function newestFirst(
  history: Pick<RepositoryHistory, "ask"> | undefined,
  scope: HistoryScopeQuery | undefined,
  commits: readonly string[],
) {
  if (commits.length < 2 || history === undefined || scope === undefined)
    return commits;
  const rows = await history.ask({ _tag: "Locate", scope, oids: commits });
  return commits
    .map((oid, index) => ({ oid, row: rows[index] ?? Infinity }))
    .sort((left, right) => left.row - right.row)
    .map(({ oid }) => oid);
}

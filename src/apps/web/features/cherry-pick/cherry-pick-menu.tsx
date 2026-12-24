import { skipToken } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import { maximumCherryPickCommits } from "#contracts/repository-operations/repository-operations.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import {
  CherryPickItems,
  type CherryPickPlan,
  type CherryPickRun,
} from "#web/features/cherry-pick/cherry-pick-items.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useOperationStart } from "#web/features/operation-recovery/use-operation.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export type CherryPick = ReturnType<typeof useCherryPick>;

export function useCherryPick(
  history: Pick<RepositoryHistory, "ask"> | undefined,
) {
  const repository = useRepositoryScope();
  const start = useOperationStart("Cherry-picking…");
  const { head } = start;
  const panel = useWorkspacePanel();
  const errorToast = useErrorToast();
  const [plan, setPlan] = useState<CherryPickPlan>();
  const request = useRef(0);
  const changes = useEnvironmentQuery(
    RepositoryChangesApi.read,
    repository === undefined || plan === undefined
      ? skipToken
      : {
          repositoryId: repository.repositoryId,
          worktreePath: repository.worktreePath,
          amend: false,
        },
    { changes: "index" },
  );

  const staged = (changes.data?.staged.length ?? 0) > 0;

  const open = (
    oids: readonly string[] | undefined,
    scope: HistoryScopeQuery | undefined,
  ) => {
    const current = ++request.current;
    setPlan(undefined);
    if (
      history === undefined ||
      scope === undefined ||
      oids === undefined ||
      oids.length > maximumCherryPickCommits
    )
      return;
    void resolvePlan(history, scope, oids, head?.commit).then(
      (resolved) => {
        if (current === request.current) setPlan(resolved);
      },
      () => undefined,
    );
  };

  const run: CherryPickRun = (result, mainline) => {
    if (plan === undefined || head === undefined) return;
    void start
      .run(
        {
          expectedHead: head.commit,
          operation: {
            _tag: "CherryPick",
            commits: plan.commits.map(({ oid }) => oid),
            mainline,
            result,
          },
        },
        plan.commits[0]?.subject,
      )
      .then((outcome) => {
        if (outcome._tag === "Ok" && outcome.value.outcome === "Staged")
          panel.dispatch({ type: "open", kind: "changes" });
        errorToast.failure("cherryPick", outcome);
      });
  };

  const action = (count: number): Action | undefined => {
    if (head === undefined || repository === undefined) return undefined;
    if (count > maximumCherryPickCommits)
      return {
        id: "cherryPick",
        label: `Cherry-pick ${count} commits`,
        group: "operation",
        enabled: false,
        reason: `${maximumCherryPickCommits.toLocaleString("en-US")} commits at most`,
        run: () => undefined,
      };
    if (plan === undefined || plan.commits.length !== count) return undefined;
    const blocked = !repository.writable
      ? "Read only"
      : !start.canRun || !repository.connected
        ? "Offline"
        : (start.blocked ??
          (plan.includedIn === head.commit
            ? head.branch === undefined
              ? "Already in HEAD"
              : "Already on this branch"
            : plan.merges > 1
              ? "Several merges"
              : undefined));
    return {
      id: "cherryPick",
      label: count === 1 ? "Cherry-pick" : `Cherry-pick ${count} commits`,
      group: "operation",
      enabled: blocked === undefined,
      ...(blocked === undefined ? {} : { reason: blocked }),
      run: () => undefined,
      submenu: {
        actions: [],
        lead: (
          <CherryPickItems
            plan={plan}
            repository={repository}
            staged={staged}
            run={run}
          />
        ),
      },
    };
  };
  return { open, action, plan, staged };
}

async function resolvePlan(
  history: Pick<RepositoryHistory, "ask">,
  scope: HistoryScopeQuery,
  oids: readonly string[],
  head: string | undefined,
): Promise<CherryPickPlan> {
  const [rows, found] = await Promise.all([
    history.ask({ _tag: "Locate", scope, oids }),
    history.ask({ _tag: "Commits", oids }),
  ]);
  const row = new Map(oids.map((oid, index) => [oid, rows[index]]));
  if (
    found.length !== oids.length ||
    found.some((commit) => row.get(commit.oid) === undefined)
  )
    throw new Error("A selected commit is not in the loaded history.");
  const commits = [...found].sort(
    (left, right) => (row.get(right.oid) ?? 0) - (row.get(left.oid) ?? 0),
  );
  const merges = commits.filter((commit) => commit.parents.length > 1);
  const merge = merges.length === 1 ? merges[0] : undefined;
  const parents =
    merge === undefined
      ? []
      : await history.ask({ _tag: "Commits", oids: merge.parents });
  const included =
    head !== undefined && (await areIncluded(history, commits, head));
  return {
    commits,
    merge,
    merges: merges.length,
    parents,
    includedIn: included ? head : undefined,
  };
}

async function areIncluded(
  history: Pick<RepositoryHistory, "ask">,
  commits: readonly RepositoryCommit[],
  head: string,
) {
  const covered = new Set(commits.flatMap(({ parents }) => parents));
  for (const { oid } of commits) {
    if (covered.has(oid)) continue;
    const relation = await history.ask({
      _tag: "Relation",
      from: oid,
      to: head,
    });
    if (relation?.ahead !== 0) return false;
  }
  return true;
}

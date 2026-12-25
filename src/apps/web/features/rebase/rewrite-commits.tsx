import { skipToken } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { maximumMessage } from "#contracts/repository-operations/repository-operations.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import {
  useChangedFiles,
  useRebaseStart,
} from "#web/features/rebase/rebase-actions.ts";
import {
  maximumPlanCommits,
  type RebasePlanRequest,
} from "#web/features/rebase/rebase-plan.ts";
import { RewordDialog } from "#web/features/rebase/reword-dialog.tsx";
import {
  type ReadyPlan,
  type Rewrite,
  type RewritePlan,
  rewritePlan,
} from "#web/features/rebase/rewrite-plan.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import {
  useRepositoryScope,
  useWorktreeState,
} from "#web/platform/query/repository-scope.tsx";

interface Rewording {
  readonly branch: string;
  readonly plan: ReadyPlan;
}

export type RewriteCommits = ReturnType<typeof useRewriteCommits>;

export function useRewriteCommits(
  history: Pick<RepositoryHistory, "ask"> | undefined,
  openPlan?: (plan: RebasePlanRequest) => void,
) {
  const repository = useRepositoryScope();
  const command = useRebaseStart();
  const { head } = command;
  const [plans, setPlans] = useState<
    Partial<Record<"drop" | "squash", RewritePlan | undefined>>
  >({});
  const [unread, setUnread] = useState(0);
  const [asked, setPending] = useWorktreeState<Rewording>();
  const pending = asked?.branch === head?.branch ? asked : undefined;
  const request = useRef(0);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const changes = useChangedFiles(
    plans.drop !== undefined || pending !== undefined,
  );
  const changed = changes.count;
  const squashMessage = useSquashMessage(plans.squash);
  const message = squashMessage.text;

  const open = (
    oids: readonly string[] | undefined,
    scope: HistoryScopeQuery | undefined,
  ) => {
    const current = ++request.current;
    if (changes.failed) changes.retry();
    if (squashMessage.failed) squashMessage.retry();
    setPlans({});
    setUnread(0);
    if (
      history === undefined ||
      scope === undefined ||
      head === undefined ||
      oids === undefined ||
      oids.length > maximumPlanCommits
    )
      return;
    const plan = (rewrite: "drop" | "squash") =>
      rewritePlan(history, scope, head.commit, rewrite, oids);
    void Promise.all([plan("drop"), plan("squash")]).then(
      ([drop, squash]) => {
        if (current === request.current) setPlans({ drop, squash });
      },
      () => {
        if (current === request.current) setUnread(oids.length);
      },
    );
  };

  const start = async (
    { branch, plan }: Rewording,
    subject: string | undefined,
  ) => {
    const started = await command.run(
      { commit: plan.head, branch },
      {
        onto: { ref: null, commit: plan.onto },
        stash: (changed ?? 0) > 0,
        plan: plan.steps,
      },
      subject,
    );
    return started !== undefined;
  };

  const actions = (): readonly Action[] => {
    if (head === undefined) return [];
    if (unread > 0)
      return [
        {
          id: "rewrite",
          label: unread === 1 ? "Reword…" : `Drop ${unread} commits`,
          enabled: false,
          reason: "History unavailable",
          run: () => undefined,
        },
      ];
    const branch = head.branch;
    const planned = (plan: RewritePlan) =>
      plan._tag === "Blocked" && openPlan !== undefined && branch !== undefined
        ? plan.instead
        : undefined;
    const plansInstead = (plan: RewritePlan, action: Rewrite) => {
      const instead = planned(plan);
      if (instead === undefined) return false;
      const { from: commit, commits } = instead;
      openPlan?.({
        ref: null,
        commit,
        from: true,
        preset: { action, commits },
      });
      return true;
    };
    const reason =
      repository?.writable !== true
        ? "Read only"
        : branch === undefined
          ? "Detached HEAD"
          : command.blocked;
    const offered = (plan: RewritePlan | undefined): plan is RewritePlan =>
      plan !== undefined &&
      (plan._tag === "Ready" || planned(plan) !== undefined);
    const availability = (
      plan: RewritePlan,
      waiting = changed === undefined,
      failed = changes.failed ? "Changes unavailable" : undefined,
    ) => {
      const blocked = reason ?? (plan._tag === "Blocked" ? undefined : failed);
      return {
        enabled:
          blocked === undefined &&
          command.canRun &&
          (plan._tag === "Blocked" || !waiting),
        ...(blocked === undefined ? {} : { reason: blocked }),
      };
    };
    const { drop, squash } = plans;
    const count = drop?.selected.length ?? 0;
    const squashed = squash?.selected.length ?? 0;
    return [
      ...(!offered(drop) || count !== 1
        ? []
        : [
            {
              id: "reword",
              label: "Reword…",
              ...availability(drop),
              run: () => {
                if (plansInstead(drop, "reword")) return;
                if (drop._tag === "Ready" && branch !== undefined)
                  setPending({ branch, plan: drop });
              },
            },
          ]),
      ...(!offered(squash)
        ? []
        : [
            {
              id: "squash",
              label: `${
                squashed === 1 ? "Squash into parent" : "Squash"
              }${squash._tag === "Blocked" ? "…" : ""}`,
              ...availability(
                squash,
                changed === undefined || message === undefined,
                squashMessage.failed ? "Message unavailable" : undefined,
              ),
              run: () => {
                if (plansInstead(squash, "squash")) return;
                if (
                  squash._tag !== "Ready" ||
                  message === undefined ||
                  branch === undefined
                )
                  return;
                const [base] = squash.steps;
                if (message.length > maximumMessage && base !== undefined) {
                  openPlan?.({
                    ref: null,
                    commit: base.commit,
                    from: true,
                    preset: {
                      action: "squash",
                      commits: squash.steps
                        .filter(({ action }) => action === "squash")
                        .map(({ commit }) => commit),
                    },
                  });
                  return;
                }
                const steps = squash.steps.map((step, index) =>
                  index === 0 ? { ...step, message } : step,
                );
                void start(
                  { branch, plan: { ...squash, steps } },
                  message.split("\n")[0],
                );
              },
            },
          ]),
      ...(!offered(drop)
        ? []
        : [
            {
              id: "drop",
              label: `Drop${drop._tag === "Blocked" ? "…" : ""}`,
              danger: true,
              ...availability(drop),
              run: () => {
                if (plansInstead(drop, "drop")) return;
                if (drop._tag === "Ready" && branch !== undefined)
                  void start({ branch, plan: drop }, drop.selected[0]?.subject);
              },
            },
          ]),
    ];
  };

  const reword = async ({ branch, plan }: Rewording, message: string) => {
    const steps = plan.steps.map((step) =>
      step.action === "drop"
        ? { ...step, action: "reword" as const, message }
        : step,
    );
    const done = await start(
      { branch, plan: { ...plan, steps } },
      message.split("\n")[0],
    );
    if (!done) return;
    setPending(undefined);
    const reworded = plan.selected[0]?.oid;
    setDrafts((kept) =>
      Object.fromEntries(
        Object.entries(kept).filter(([commit]) => commit !== reworded),
      ),
    );
  };

  return {
    open,
    actions,
    pending,
    running: command.running,
    drafts,
    edit: (commit: string, message: string) =>
      setDrafts({ ...drafts, [commit]: message }),
    reword,
    cancel: () => setPending(undefined),
  };
}

function useSquashMessage(plan: RewritePlan | undefined) {
  const repository = useRepositoryScope();
  const sources =
    plan?._tag === "Ready"
      ? plan.steps.slice(
          0,
          plan.steps.findLastIndex(({ action }) => action === "squash") + 1,
        )
      : [];
  const read = useEnvironmentQuery(
    CommitInspectionApi.messages,
    repository === undefined || sources.length === 0
      ? skipToken
      : {
          repositoryId: repository.repositoryId,
          worktreePath: repository.worktreePath,
          oids: sources.map(({ commit }) => commit),
        },
    { changes: "none" },
  );
  return {
    text: read.data?.map(({ message }) => message.trim()).join("\n\n"),
    failed: read.data === undefined && read.isError && !read.isFetching,
    retry: () => void read.refetch(),
  };
}

export function RewordCommit({
  rewrite,
}: {
  readonly rewrite: RewriteCommits;
}) {
  const { pending } = rewrite;
  if (pending === undefined) return null;
  const commit = pending.plan.selected[0]?.oid ?? "";
  return (
    <RewordDialog
      key={commit}
      commit={commit}
      edited={rewrite.drafts[commit]}
      edit={(message) => rewrite.edit(commit, message)}
      running={rewrite.running}
      reword={(message) => void rewrite.reword(pending, message)}
      cancel={rewrite.cancel}
    />
  );
}

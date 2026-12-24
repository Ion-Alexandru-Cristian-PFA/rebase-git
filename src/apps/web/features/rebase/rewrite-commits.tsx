import { skipToken } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import { quotedSubject } from "#web/features/operation-recovery/operation-messages.ts";
import {
  unpushedCount,
  useChangedFileCount,
  useRebaseStart,
} from "#web/features/rebase/rebase-actions.ts";
import { maximumPlanCommits } from "#web/features/rebase/rebase-plan.ts";
import { RewordDialog } from "#web/features/rebase/reword-dialog.tsx";
import {
  type ReadyPlan,
  type Rewrite,
  type RewritePlan,
  rewritePlan,
} from "#web/features/rebase/rewrite-plan.ts";
import { useScopedRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import {
  useRepositoryScope,
  useWorktreeState,
} from "#web/platform/query/repository-scope.tsx";

interface PendingRewrite {
  readonly kind: Rewrite;
  readonly branch: string;
  readonly plan: ReadyPlan;
  readonly subject: string | undefined;
}

export type RewriteCommits = ReturnType<typeof useRewriteCommits>;

export function useRewriteCommits(
  history: Pick<RepositoryHistory, "ask"> | undefined,
) {
  const repository = useRepositoryScope();
  const { refs } = useScopedRepositoryRefs();
  const command = useRebaseStart();
  const { head } = command;
  const [plans, setPlans] = useState<
    Partial<Record<"drop" | "squash", RewritePlan | undefined>>
  >({});
  const [asked, setPending] = useWorktreeState<PendingRewrite>();
  const pending = asked?.branch === head?.branch ? asked : undefined;
  const request = useRef(0);
  const changed = useChangedFileCount(
    plans.drop !== undefined || pending !== undefined,
  );
  const message = useSquashMessage(plans.squash);
  const unpushed = unpushedCount(refs, head?.branch);

  const open = (
    oids: readonly string[] | undefined,
    scope: HistoryScopeQuery | undefined,
  ) => {
    const current = ++request.current;
    setPlans({});
    if (
      history === undefined ||
      scope === undefined ||
      head === undefined ||
      oids === undefined ||
      oids.length > maximumPlanCommits
    )
      return;
    const plan = (rewrite: "drop" | "squash") =>
      rewritePlan(history, scope, head.commit, rewrite, oids, unpushed);
    void Promise.all([plan("drop"), plan("squash")]).then(
      ([drop, squash]) => {
        if (current === request.current) setPlans({ drop, squash });
      },
      () => undefined,
    );
  };

  const start = async ({ branch, plan, subject }: PendingRewrite) => {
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
    const branch = head.branch;
    const blocked = (plan: RewritePlan) =>
      repository?.writable !== true
        ? "Read only"
        : branch === undefined
          ? "Detached HEAD"
          : (command.blocked ??
            (plan._tag === "Blocked"
              ? plan.reason
              : changed === undefined
                ? "Checking changes…"
                : undefined));
    const availability = (reason: string | undefined) => ({
      group: "operation" as const,
      enabled: reason === undefined && command.canRun,
      ...(reason === undefined ? {} : { reason }),
    });
    const { drop, squash } = plans;
    const count = drop?.selected.length ?? 0;
    const squashed = squash?.selected.length ?? 0;
    return [
      ...(drop === undefined || count !== 1
        ? []
        : [
            {
              id: "reword",
              label: "Reword…",
              ...availability(blocked(drop)),
              run: () => {
                if (drop._tag === "Ready" && branch !== undefined)
                  setPending({
                    kind: "reword",
                    branch,
                    plan: drop,
                    subject: undefined,
                  });
              },
            },
          ]),
      ...(squash === undefined
        ? []
        : [
            {
              id: "squash",
              label: `${
                squashed === 1
                  ? "Squash into parent"
                  : `Squash ${squashed} commits`
              }${squash._tag === "Ready" && squash.pushed ? "…" : ""}`,
              ...availability(blocked(squash) ?? message.reason),
              run: () => {
                const { text } = message;
                if (
                  squash._tag !== "Ready" ||
                  text === undefined ||
                  branch === undefined
                )
                  return;
                const rewrite: PendingRewrite = {
                  kind: "squash",
                  branch,
                  subject: text.split("\n")[0],
                  plan: {
                    ...squash,
                    steps: squash.steps.map((step, index) =>
                      index === 0 ? { ...step, message: text } : step,
                    ),
                  },
                };
                if (squash.pushed) setPending(rewrite);
                else void start(rewrite);
              },
            },
          ]),
      ...(drop === undefined
        ? []
        : [
            {
              id: "drop",
              label: count === 1 ? "Drop commit…" : `Drop ${count} commits…`,
              ...availability(blocked(drop)),
              run: () => {
                if (drop._tag === "Ready" && branch !== undefined)
                  setPending({
                    kind: "drop",
                    branch,
                    plan: drop,
                    subject: drop.selected[0]?.subject,
                  });
              },
            },
          ]),
    ];
  };

  const confirm = async () => {
    if (pending === undefined) return;
    await start(pending);
    setPending(undefined);
  };

  const reword = async (rewording: PendingRewrite, message: string) => {
    const { plan } = rewording;
    const done = await start({
      ...rewording,
      subject: message.split("\n")[0],
      plan: {
        ...plan,
        steps: plan.steps.map((step) =>
          step.action === "drop"
            ? { ...step, action: "reword", message }
            : step,
        ),
      },
    });
    if (done) setPending(undefined);
  };

  return {
    open,
    actions,
    pending,
    running: command.running,
    confirm: () => void confirm(),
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
  return read.data !== undefined
    ? {
        text: read.data.map(({ message }) => message.trim()).join("\n\n"),
        reason: undefined,
      }
    : {
        text: undefined,
        reason: read.isError ? "Message unavailable" : "Loading message…",
      };
}

export function RewriteConfirmation({
  rewrite,
}: {
  readonly rewrite: RewriteCommits;
}) {
  const { pending } = rewrite;
  if (pending === undefined) return null;
  if (pending.kind === "reword")
    return (
      <RewordDialog
        key={pending.plan.selected[0]?.oid}
        commit={pending.plan.selected[0]?.oid ?? ""}
        pushed={pending.plan.pushed}
        running={rewrite.running}
        reword={(message) => void rewrite.reword(pending, message)}
        cancel={rewrite.cancel}
      />
    );
  const { branch, plan } = pending;
  const count = plan.selected.length;
  const drops = pending.kind === "drop";
  const verb = drops ? "Drop" : "Squash";
  const subject = quotedSubject(plan.selected[0]?.subject ?? "");
  return (
    <ConfirmNotice
      notice="rebase"
      action={count === 1 ? `${verb} commit` : `${verb} ${count} commits`}
      busy={rewrite.running ? (drops ? "Dropping" : "Squashing") : undefined}
      onCancel={rewrite.cancel}
      onConfirm={rewrite.confirm}
      title={
        count === 1
          ? drops
            ? `Drop ${subject} from ${branch}?`
            : `Squash ${subject} into its parent?`
          : `${verb} ${count} commits ${drops ? "from" : "on"} ${branch}?`
      }
    >
      {plan.pushed ? (
        <p>
          {count === 1 && drops
            ? "It was already pushed"
            : "This changes pushed commits"}
          , so you'll need to force-push afterwards.
        </p>
      ) : null}
    </ConfirmNotice>
  );
}

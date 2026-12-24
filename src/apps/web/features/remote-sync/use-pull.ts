import { skipToken } from "@tanstack/react-query";
import { useRef } from "react";
import type { RouteFailure } from "#contracts/environment-connection/environment-route.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  type BranchPulled,
  type DivergedPull,
  type FetchFailed,
  type PullBranch,
  type PullStash,
  RepositoryPullApi,
} from "#contracts/repository-pull/repository-pull.contract.ts";
import { RepositoryPushApi } from "#contracts/repository-push/repository-push.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import type { StillApplies } from "#web/features/notifications/notification-stack.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useOpenConflicts } from "#web/features/operation-recovery/use-operation.ts";
import { useScopedRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import {
  remoteMoved,
  remoteProblems,
  resolvePushTarget,
} from "#web/features/remote-sync/push-target.ts";
import { useStashCommands } from "#web/features/stashes/stashes.ts";
import { useOpenChanges } from "#web/features/working-changes/show-change.ts";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  type FailureMessages,
  gitMessage,
  rejection,
} from "#web/platform/query/request-failure.ts";
import { answer, useCommand } from "#web/platform/query/use-command.ts";

const fetchProblems: Record<
  Exclude<FetchFailed["reason"], "Failed">,
  string
> = {
  ...remoteProblems,
  GitUnavailable: "Git could not start on the server.",
  Timeout: "The remote took too long to answer.",
  OutputTooLarge: "Git returned more output than Rebase can read.",
};

function useFetch() {
  const scope = useRepositoryScope();
  const repositoryId = scope?.repositoryId;
  const status = useEnvironmentQuery(
    RepositoryPullApi.fetchStatus,
    repositoryId === undefined ? skipToken : { repositoryId },
    { changes: "refs" },
  );
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const command = useCommand(RepositoryPullApi.fetch, {
    progress: ({ percent }) => statusToast.advance("pull", percent),
  });
  const { run } = command;
  const execute = async (
    branch: string,
    {
      remote,
      retry = () => void execute(branch, { remote }),
    }: {
      readonly remote?: string | undefined;
      readonly retry?: () => void;
    } = {},
  ): Promise<boolean> => {
    if (repositoryId === undefined) return false;
    const result = await run({
      repositoryId,
      branch,
      ...(remote === undefined ? {} : { remote }),
    });
    if (result._tag === "Ok" || result._tag === "Cancelled")
      statusToast.close("fetch");
    else
      errorToast.show(
        "fetch",
        describeFailure(result, {
          FetchFailed: ({ reason, detail }) =>
            reason === "Failed" ? gitMessage(detail) : fetchProblems[reason],
        }),
        { label: "Retry", run: retry },
      );
    return result._tag === "Ok";
  };
  return {
    status: status.data,
    ready: status.data !== undefined && scope?.connected === true,
    fetching: status.data?.fetching === true || command.running,
    running: command.running,
    failed: status.data?.failure !== undefined && !command.running,
    execute,
  };
}

export function useBranchPlace() {
  const displayed = useRepositoryScope()?.worktreePath;
  const { refs } = useScopedRepositoryRefs();
  return refs === undefined
    ? undefined
    : (branch: string): StillApplies => {
        const at = branchPlace(refs, displayed, branch);
        return (now) => branchPlace(now.refs, now.worktreePath, branch) === at;
      };
}

function branchPlace(
  { worktrees }: RepositoryRefs,
  displayed: string | undefined,
  branch: string,
) {
  return JSON.stringify([
    displayed,
    worktrees.find(({ head }) => head.branch === branch)?.path,
  ]);
}

export function usePull() {
  const scope = useRepositoryScope();
  const fetch = useFetch();
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const stashes = useStashCommands();
  const push = useCommand(RepositoryPushApi.push).latest;
  const title = useRef("Pulling");
  const retry = useRef(() => {});
  const command = useCommand(RepositoryPullApi.pull, {
    before: async ({ branch, strategy }) => {
      const fetched = await fetch.execute(branch, {
        retry: retry.current,
      });
      title.current =
        strategy === undefined ? "Pulling" : integrationSteps[strategy.kind];
      if (fetched) statusToast.progress("pull", title.current, { percent: 0 });
      return fetched;
    },
    progress: ({ percent, largeFiles }) =>
      largeFiles
        ? statusToast.progress("pull", "Pulling large files", {
            percent,
            cancel: () => command.cancel(),
          })
        : statusToast.progress("pull", title.current, { percent }),
    answers: (value, input) =>
      value.outcome === "Stopped" && value.worktreePath === input.worktreePath
        ? [
            answer(
              RepositoryOperationsApi.read,
              {
                repositoryId: input.repositoryId,
                worktreePath: input.worktreePath,
              },
              value.operation,
            ),
          ]
        : [],
  });
  const pulling = command.running;
  const { run, canRun } = command;
  const worktreePath = scope?.worktreePath;
  const placeOf = useBranchPlace();
  const { refs, read } = useScopedRepositoryRefs();
  const openChanges = useOpenChanges();
  const openConflicts = useOpenConflicts();

  const applyStash = ({ oid, worktreePath }: PullStash, branch: string) => ({
    label: "Apply",
    worktreePath,
    run: () =>
      void stashes.restore(
        { oid, restoreIndex: true, drop: true, onlyOn: branch },
        `Your changes are back in ${worktreeName(worktreePath)}`,
        worktreePath,
      ),
  });

  const pull = async (
    branch: string,
    strategy?: PullChoice,
    { askedBefore = false, followsRemote = false } = {},
  ): Promise<void> => {
    if (!canRun || pulling) return;
    retry.current = () => void pull(branch, strategy);
    statusToast.progress("pull", "Fetching", { percent: 0 });
    const result = await run({
      branch,
      ...(strategy === undefined ? {} : { strategy }),
    });
    const failure = result._tag === "Ok" ? undefined : rejection(result);
    if (failure?._tag === "UpstreamMoved" && strategy !== undefined) {
      const upstream = followsRemote
        ? resolvePushTarget(await read(), branch)?.upstream?.remoteOid
        : undefined;
      return pull(
        branch,
        upstream === undefined ? undefined : { ...strategy, upstream },
        { askedBefore: true },
      );
    }
    if (
      result._tag === "Ok" &&
      push?.input?.branch === branch &&
      push.result !== undefined &&
      push.result._tag !== "Ok" &&
      remoteMoved(rejection(push.result))
    )
      statusToast.close("push");
    if (failure?._tag === "PullDiverged") {
      const choice = (kind: PullChoice["kind"], label: string) => ({
        label,
        run: () =>
          void pull(branch, { kind, upstream: failure.upstreamCommit }),
      });
      statusToast.choose(
        "pull",
        `${branch} has diverged${askedBefore ? " further" : ""}`,
        [choice("rebase", "Rebase"), choice("merge", "Merge")],
        placeOf?.(branch),
      );
    } else if (failure?._tag === "PullStashKept")
      errorToast.show(
        "pull",
        `${failure.busy ? "Another Git operation is running.\n" : ""}${inStashes(failure.stash)}`,
        applyStash(failure.stash, branch),
      );
    else if (result._tag !== "Ok")
      errorToast.failure("pull", result, pullFailureMessages);
    else if (result.value.outcome === "Stopped") {
      if (result.value.worktreePath === worktreePath) {
        statusToast.close("pull");
        openConflicts(result.value.operation);
      } else
        errorToast.show("pull", "Resolve the conflicts in the other worktree.");
    } else if (result.value.movedToStash !== undefined)
      statusToast.warning(
        "pull",
        pulledTitle(result.value.outcome, branch),
        inStashes(result.value.movedToStash),
        applyStash(result.value.movedToStash, branch),
      );
    else if (result.value.stashKept)
      statusToast.warning(
        "pull",
        `${pulledTitle(result.value.outcome, branch)}, but your changes conflict`,
        "A copy is saved in Stashes.",
        openChanges(
          refs?.worktrees.find((worktree) => worktree.head.branch === branch)
            ?.path,
        ),
      );
    else {
      const { outcome } = result.value;
      const title = pulledTitle(outcome, branch);
      if (outcome === "UpToDate") statusToast.done("pull", title, "Up to date");
      else if (outcome === "FastForwarded")
        statusToast.done("pull", title, "Pulled");
      else statusToast.success("pull", title);
    }
  };

  return {
    available: scope !== undefined,
    allowed: canRun,
    canRun,
    pull: (branch: string) => pull(branch),
    pullAs: (branch: string, strategy: PullChoice) =>
      pull(branch, strategy, { followsRemote: true }),
    pulling,
    ready: fetch.ready,
    fetch: (branch = "HEAD", remote?: string) =>
      fetch.execute(branch, { remote }),
    fetchedAt: fetch.status?.fetchedAt,
    fetching: fetch.fetching,
    fetchRunning: fetch.running,
    fetchFailed: fetch.failed,
    skippedWorktrees: fetch.status?.skippedWorktrees,
  };
}

export type Pull = ReturnType<typeof usePull>;

export type PullChoice = NonNullable<PullBranch["strategy"]>;

const integrationSteps: Record<DivergedPull, string> = {
  rebase: "Rebasing",
  merge: "Merging",
};

function inStashes(stash: PullStash) {
  return `Your changes from ${worktreeName(stash.worktreePath)} are in Stashes.`;
}

function pulledTitle(
  outcome: Exclude<BranchPulled["outcome"], "Stopped">,
  branch: string,
) {
  switch (outcome) {
    case "UpToDate":
      return `${branch} is already up to date`;
    case "FastForwarded":
      return `Pulled ${branch}`;
    case "Rebased":
      return `Pulled and rebased ${branch}`;
    case "Merged":
      return `Pulled and merged ${branch}`;
  }
}

const pullFailureMessages: FailureMessages<
  RouteFailure<typeof RepositoryPullApi.pull>
> = {
  PullWouldOverwrite: ({ paths }) =>
    paths.length === 1
      ? `Untracked ${fileName(paths[0] ?? "")} is in the way.`
      : "Untracked files are in the way.",
  UpstreamMissing: ({ upstream }) =>
    upstream === undefined
      ? "No upstream branch."
      : "The remote branch was deleted.",
  UpstreamMoved: () => "The remote branch moved.",
  BranchMissing: () => "The branch no longer exists.",
};

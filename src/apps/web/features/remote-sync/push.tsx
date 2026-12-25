import { IconArrowUp } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { RepositoryPushApi } from "#contracts/repository-push/repository-push.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { ToolbarButton } from "#web/components/ui/toolbar-button.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  activeHead,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import {
  describeProgress,
  describePushed,
  destinationName,
  type ForcePushReview,
  fastForwardRequest,
  forcePushRequest,
  forcePushReview,
  type PushRequest,
  type PushTarget,
  pushedVerb,
  pushFailureMessages,
  pushLabel,
  remoteMoved,
  resolvePushTarget,
} from "#web/features/remote-sync/push-target.ts";
import {
  type Pull,
  useBranchPlace,
} from "#web/features/remote-sync/use-pull.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  rejection,
} from "#web/platform/query/request-failure.ts";
import {
  type CommandFailure,
  useCommand,
} from "#web/platform/query/use-command.ts";

export type Push = ReturnType<typeof usePush>;

export function usePush(pull: Pick<Pull, "pull" | "fetch">) {
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const { refs, read } = useScopedRepositoryRefs();
  const verification = useCommand(RepositoryPushApi.verify);
  const title = useRef<string | null>(null);
  const largeFiles = useRef(false);
  const command = useCommand(RepositoryPushApi.push, {
    progress: (update) => {
      if (title.current === null) return;
      if (!update.largeFiles && !largeFiles.current) return;
      largeFiles.current = update.largeFiles;
      statusToast.progress(
        "push",
        update.largeFiles ? "Pushing large files" : title.current,
        {
          cancel: () => command.cancel(),
          ...(update.largeFiles ? { percent: update.percent } : {}),
        },
      );
    },
  });
  const placeOf = useBranchPlace();
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const [review, setReview] = useState<ForcePushReview | null>(null);
  const [pushing, setPushing] = useState(false);
  const running = command.running || verification.running || pushing;
  const worktreePath = useRepositoryScope()?.worktreePath;
  const head = useActiveHead();
  const source = JSON.stringify([worktreePath, head?.branch, head?.commit]);
  const [reviewedSource, setReviewedSource] = useState(source);
  if (reviewedSource !== source) {
    setReviewedSource(source);
    if (
      !pushing &&
      (review?.branch !== head?.branch || review?.sourceOid !== head?.commit)
    )
      setReview(null);
  }

  const verify = async (
    request: PushRequest,
    pushed: RepositoryRefs | undefined,
  ) => {
    const { branch, destination, setUpstream } = request;
    const name = destinationName(destination);
    const target = pushed?.branches.find(
      (local) => local.name === branch,
    )?.target;
    const previous =
      pushed?.remoteBranches.find(
        (remote) =>
          remote.remote === destination.remote &&
          remote.name === destination.branch,
      )?.target ?? null;
    statusToast.progress("push", `Checking ${name}`);
    const result = await verification.run({
      destination,
      ...(setUpstream && target ? { publish: { branch, target } } : {}),
    });
    if (result._tag !== "Ok")
      statusToast.warning("push", `Couldn't verify ${name}`, undefined, {
        label: "Verify",
        run: () => void verify(request, pushed),
      });
    else if (result.value === target)
      statusToast.success(
        "push",
        `${describePushed(request)} before it was cancelled`,
      );
    else if (result.value === previous)
      statusToast.success("push", `Push cancelled, ${name} is unchanged`);
    else statusToast.warning("push", `${name} changed`);
  };

  const pushBranch = (
    request: PushRequest,
    reviewed: boolean,
    pushed = refs,
    committed?: string,
    pulled = false,
  ) => {
    if (!command.canRun || running) return;
    statusToast.close("commit");
    const describe = (result: CommandFailure<typeof RepositoryPushApi.push>) =>
      describeFailure(result, pushFailureMessages(request.branch));
    largeFiles.current = false;
    title.current = null;
    if (reviewed) setPushing(true);
    else {
      title.current = describeProgress(request);
      statusToast.progress("push", title.current, {
        cancel: command.cancel,
      });
    }
    void command.run(request).then(async (result) => {
      if (
        result._tag !== "Ok" &&
        !reviewed &&
        !request.setUpstream &&
        !pulled &&
        remoteMoved(rejection(result)) &&
        (await checkedOut()) === request.branch
      )
        return pullAndPush(request);
      if (result._tag === "Ok") {
        const title = describePushed(request);
        if (reviewed) statusToast.success("push", title);
        else statusToast.done("push", title, pushedVerb(request));
      } else if (result._tag === "Cancelled") void verify(request, pushed);
      else if (!request.setUpstream && remoteMoved(rejection(result))) {
        void pull.fetch(request.branch);
        errorToast.show(
          "push",
          describe(result),
          {
            label: "Pull",
            onlyHere: true,
            run: () => void pull.pull(request.branch),
          },
          placeOf?.(request.branch),
        );
      } else if (committed === undefined)
        errorToast.failure("push", result, pushFailureMessages(request.branch));
      else errorToast.show("push", describe(result));
      if (!reviewed) return;
      setPushing(false);
      setReview(null);
    });
  };

  const checkedOut = async () => {
    const fresh = await read();
    return fresh && activeHead(fresh, worktreePath ?? "")?.branch;
  };

  const pullAndPush = ({ branch, destination, mode }: PushRequest) => {
    const to = destinationName(destination);
    statusToast.close("push");
    void pull.pull(branch, undefined, {
      upstream: to,
      tip: mode.sourceOid,
      push: async (tip) => {
        const fresh = await read();
        const target = resolvePushTarget(fresh, branch);
        const request = target && fastForwardRequest(target);
        if (
          request?.mode.sourceOid === tip &&
          destinationName(request.destination) === to
        )
          pushBranch(request, false, fresh, undefined, true);
      },
    });
  };

  const requestForcePush = (target: PushTarget) => {
    const review = forcePushReview(target);
    if (review === undefined || running) return;
    setReview(review);
  };

  return {
    canRun: command.canRun,
    running,
    checking: verification.running,
    stoppable: command.running && review === null,
    review,
    reviewTrigger,
    requestForcePush,
    push: (target: PushTarget, pushed?: RepositoryRefs, committed?: string) => {
      const request = fastForwardRequest(target);
      if (request !== undefined) pushBranch(request, false, pushed, committed);
    },
    pullAndPush: (target: PushTarget) => {
      const request = fastForwardRequest(target);
      if (request !== undefined) pullAndPush(request);
    },
    confirm: () => {
      if (review !== null) pushBranch(forcePushRequest(review), true);
    },
    cancel: () => {
      setReview(null);
      reviewTrigger.current?.focus();
    },
    stop: command.cancel,
  };
}

function canPush(push: Push, target: PushTarget, operationBusy: boolean) {
  const upstream = target.upstream;
  const tracked = upstream !== undefined && !upstream.gone;
  const busy = !push.canRun || operationBusy || push.running;
  return !busy && target.tip !== undefined && (!tracked || upstream.ahead > 0);
}

export function PushButton({
  push,
  target,
  operationBusy,
  className,
}: {
  readonly push: Push;
  readonly target: PushTarget;
  readonly operationBusy: boolean;
  readonly className?: string;
}) {
  const upstream = target.upstream;
  const outgoing = upstream === undefined || upstream.gone ? 0 : upstream.ahead;
  return (
    <ToolbarButton
      className={className}
      disabled={!canPush(push, target, operationBusy)}
      focusableWhenDisabled
      aria-label={push.running ? "Pushing" : describePush(target)}
      onClick={() => push.push(target)}
    >
      <IconArrowUp aria-hidden="true" className="size-3.5" />
      {push.running || outgoing === 0 ? null : (
        <span className="text-success tabular-nums">{outgoing}</span>
      )}
    </ToolbarButton>
  );
}

function describePush(target: PushTarget) {
  const { branch, upstream } = target;
  if (upstream === undefined || upstream.gone) return pushLabel(target);
  const name = destinationName(upstream.destination);
  if (upstream.ahead === 0) return `Push ${branch} to ${name}`;
  return `Push ${upstream.ahead} commits to ${name}`;
}

import {
  IconAlertTriangle,
  IconArrowBarToDown,
  IconArrowBarUp,
  IconArrowUp,
  IconChevronDown,
  IconCloudOff,
  IconCloudUp,
  IconGitFork,
  IconRefresh,
  type TablerIcon,
} from "@tabler/icons-react";
import { useLayoutEffect, useRef } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { useWorktreeOperation } from "#web/features/operation-recovery/use-operation.ts";
import {
  isUnborn,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { AddRemote } from "#web/features/remote-sync/add-remote.tsx";
import type { Push } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  type PushTarget,
  resolvePushTarget,
} from "#web/features/remote-sync/push-target.ts";
import type { Pull } from "#web/features/remote-sync/use-pull.ts";
import { focusWasLost } from "#web/lib/focus.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function useBranchSync(pull: Pull, push: Push) {
  const scope = useRepositoryScope();
  const { refs } = useScopedRepositoryRefs();
  const recovery = useWorktreeOperation(scope);
  const recoveryBusy =
    recovery !== null &&
    (recovery.busy ||
      recovery.checking ||
      (recovery.operation !== null && recovery.operation.kind !== "idle"));
  const head = useActiveHead();
  const activeBranch = head?.branch;
  const incoming =
    refs?.branches.find(({ name }) => name === activeBranch)?.upstream
      ?.behind ?? 0;
  const pushTarget = isUnborn(head?.commit)
    ? undefined
    : resolvePushTarget(refs, activeBranch);
  const upstream = pushTarget?.upstream;
  const pullBranch = () => {
    if (push.review !== null && !push.running) push.cancel();
    if (activeBranch !== undefined) void pull.pull(activeBranch);
  };
  return {
    scope,
    activeBranch,
    incoming,
    pushTarget,
    recoveryBusy,
    diverged:
      upstream !== undefined &&
      !upstream.gone &&
      upstream.ahead > 0 &&
      upstream.behind > 0,
    ready: pull.canRun && pull.ready && !recoveryBusy && !pull.pulling,
    hasRemotes: (refs?.remoteProviders?.length ?? 0) > 0,
    needsRemote: refs?.remoteProviders?.length === 0,
    pullBranch,
  };
}

const fetchFailedLabel = "Fetch failed, try again";
const staleLabel = ", last fetch failed";

interface SyncStep {
  readonly label: string;
  readonly Icon: TablerIcon;
  readonly count?: number;
  readonly describe?: string;
  readonly run?: (() => void) | undefined;
}

export function SyncButton({
  pull,
  push,
}: {
  readonly pull: Pull;
  readonly push: Push;
}) {
  const sync = useBranchSync(pull, push);
  const { status } = useEnvironment().status;
  const { activeBranch, pushTarget, ready } = sync;
  const upstream = pushTarget?.upstream;
  const tracked = upstream !== undefined && !upstream.gone;
  const running = pull.pulling || push.running || pull.fetchRunning;
  const choosing = sync.diverged && !running;
  const shape = choosing ? "choice" : sync.needsRemote ? "remote" : "step";
  const lastShape = useRef(shape);
  useLayoutEffect(() => {
    if (lastShape.current !== shape && focusWasLost())
      push.reviewTrigger.current?.focus();
    lastShape.current = shape;
  }, [shape, push.reviewTrigger]);
  if (sync.scope?.connected === false)
    return (
      <Button disabled variant="outline" className="bg-transparent">
        <IconCloudOff aria-hidden="true" />
        {status}
      </Button>
    );
  if (sync.needsRemote)
    return <AddRemote trigger={<Button variant="outline" />} />;
  if (!sync.hasRemotes) return null;
  const canPush =
    push.canRun && !sync.recoveryBusy && !push.running && !pull.pulling;
  const pullChanges =
    ready && !push.running && tracked ? sync.pullBranch : undefined;
  const pushChanges =
    canPush && pushTarget !== undefined
      ? () => push.push(pushTarget)
      : undefined;
  const fetch =
    pull.ready && !pull.pulling && !pull.fetchRunning
      ? () => pull.fetch(activeBranch)
      : undefined;
  const step = nextStep({
    pull,
    push,
    target: pushTarget,
    fetch,
    pullChanges,
    pushChanges,
  });
  const destination =
    upstream === undefined ? undefined : destinationName(upstream.destination);
  const menu = (
    <DropdownMenuContent
      align="start"
      className="w-fit min-w-52 max-w-[min(22rem,90vw)]"
    >
      <DropdownMenuItem disabled={fetch === undefined} onClick={fetch}>
        <IconRefresh aria-hidden="true" />
        {pull.fetchFailed ? fetchFailedLabel : "Fetch"}
      </DropdownMenuItem>
      {tracked ? (
        <DropdownMenuItem
          className="h-auto min-h-8 py-1 wrap-anywhere"
          disabled={pullChanges === undefined}
          onClick={pullChanges}
        >
          <IconArrowBarToDown aria-hidden="true" />
          Pull from {destination}
        </DropdownMenuItem>
      ) : null}
      {pushTarget === undefined ? null : (
        <DropdownMenuItem
          className="h-auto min-h-8 py-1 wrap-anywhere"
          disabled={
            pushChanges === undefined ||
            sync.diverged ||
            (tracked && upstream.ahead === 0)
          }
          onClick={pushChanges}
        >
          <IconArrowUp aria-hidden="true" />
          {tracked ? `Push to ${destination}` : publishLabel(pushTarget)}
        </DropdownMenuItem>
      )}
      {tracked && pushTarget !== undefined ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive data-highlighted:text-destructive"
            disabled={
              !canPush ||
              upstream.remoteOid === undefined ||
              (upstream.ahead === 0 && upstream.behind === 0)
            }
            onClick={() => push.requestForcePush(pushTarget)}
          >
            <IconArrowBarUp aria-hidden="true" />
            Force push…
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  );
  const stale = pull.fetchFailed && step.describe !== fetchFailedLabel;
  if (choosing && upstream !== undefined)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={push.reviewTrigger}
          render={
            <Button
              variant="outline"
              className="border-warning/30 bg-warning-surface text-warning tabular-nums hover:bg-warning-surface hover:text-warning aria-expanded:bg-warning-surface aria-expanded:text-warning dark:bg-warning-surface dark:hover:bg-warning-surface"
            />
          }
          aria-label={`Diverged from ${destination}, ${upstream.ahead} ahead and ${upstream.behind} behind${stale ? staleLabel : ""}`}
        >
          {stale ? (
            <IconAlertTriangle aria-hidden="true" />
          ) : (
            <IconGitFork aria-hidden="true" />
          )}
          Diverged
          <span className="flex items-center gap-0.5">
            <IconArrowBarToDown aria-hidden="true" className="size-3.5" />
            {upstream.behind}
          </span>
          <span className="flex items-center gap-0.5">
            <IconArrowUp aria-hidden="true" className="size-3.5" />
            {upstream.ahead}
          </span>
          <IconChevronDown aria-hidden="true" className="size-3.5" />
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    );
  return (
    <div className="flex shrink-0">
      <Button
        variant="outline"
        className="rounded-r-none border-r-0 px-3 data-disabled:pointer-events-none data-disabled:opacity-40"
        aria-label={
          stale ? `${step.describe ?? step.label}${staleLabel}` : step.describe
        }
        disabled={step.run === undefined}
        focusableWhenDisabled
        onClick={step.run}
      >
        <step.Icon aria-hidden="true" />
        {step.label}
        {step.count === undefined ? null : (
          <span className="tabular-nums">{step.count}</span>
        )}
        {stale ? (
          <IconAlertTriangle aria-hidden="true" className="text-warning" />
        ) : null}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={push.reviewTrigger}
          render={
            <Button
              variant="outline"
              size="icon"
              className="w-7 rounded-l-none sm:w-7"
            />
          }
          aria-label="More sync actions"
        >
          <IconChevronDown aria-hidden="true" className="size-3.5" />
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    </div>
  );
}

function nextStep({
  pull,
  push,
  target,
  fetch,
  pullChanges,
  pushChanges,
}: {
  readonly pull: Pull;
  readonly push: Push;
  readonly target: PushTarget | undefined;
  readonly fetch: (() => void) | undefined;
  readonly pullChanges: (() => void) | undefined;
  readonly pushChanges: (() => void) | undefined;
}): SyncStep {
  if (pull.pulling) return { label: "Pulling", Icon: IconArrowBarToDown };
  if (push.running) return { label: "Pushing", Icon: IconArrowUp };
  if (pull.fetchRunning) return { label: "Fetching", Icon: IconRefresh };
  const upstream = target?.upstream;
  if (target !== undefined && (upstream === undefined || upstream.gone))
    return {
      label: "Publish",
      Icon: IconCloudUp,
      describe: publishLabel(target),
      run: pushChanges,
    };
  if (upstream !== undefined && upstream.behind > 0)
    return {
      label: "Pull",
      Icon: IconArrowBarToDown,
      count: upstream.behind,
      describe: `Pull ${commits(upstream.behind)} from ${destinationName(upstream.destination)}`,
      run: pullChanges,
    };
  if (upstream !== undefined && upstream.ahead > 0)
    return {
      label: "Push",
      Icon: IconArrowUp,
      count: upstream.ahead,
      describe: `Push ${commits(upstream.ahead)} to ${destinationName(upstream.destination)}`,
      run: pushChanges,
    };
  return pull.fetchFailed
    ? {
        label: "Fetch failed",
        Icon: IconRefresh,
        describe: fetchFailedLabel,
        run: fetch,
      }
    : { label: "Fetch", Icon: IconRefresh, run: fetch };
}

function publishLabel({ branch, upstream }: PushTarget) {
  return upstream === undefined
    ? `Publish ${branch}`
    : `Publish ${branch} to ${destinationName(upstream.destination)}`;
}

function commits(count: number) {
  return `${count} ${count === 1 ? "commit" : "commits"}`;
}

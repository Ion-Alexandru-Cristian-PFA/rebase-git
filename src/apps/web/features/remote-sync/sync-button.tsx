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
import { useBriefFeedback } from "#web/features/clipboard/copy-pill.tsx";
import { useWorktreeOperation } from "#web/features/operation-recovery/use-operation.ts";
import {
  isUnborn,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { AddRemote } from "#web/features/remote-sync/add-remote.tsx";
import { PublishItems } from "#web/features/remote-sync/publish-menu.tsx";
import type { Push } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  publishChoices,
  resolvePushTarget,
} from "#web/features/remote-sync/push-target.ts";
import {
  nextStep,
  retryLabel,
  staleLabel,
} from "#web/features/remote-sync/sync-step.ts";
import type { Pull } from "#web/features/remote-sync/use-pull.ts";
import {
  ShortcutKeys,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { ageLabel, useNow } from "#web/lib/age-label.ts";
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
  const publishes =
    pushTarget === undefined || tracked ? [] : publishChoices(pushTarget);
  const choosing = (sync.diverged || publishes.length > 1) && !running;
  const [fetched, setFetched] = useBriefFeedback<true>();
  const shape = choosing ? "choice" : sync.needsRemote ? "remote" : "step";
  const lastShape = useRef(shape);
  useLayoutEffect(() => {
    if (lastShape.current !== shape && focusWasLost())
      push.reviewTrigger.current?.focus();
    lastShape.current = shape;
  }, [shape, push.reviewTrigger]);
  const button = useRef<HTMLButtonElement>(null);
  useShortcut("sync", button);
  const keys = (
    <ShortcutKeys
      className="hidden @min-[64rem]/workspace:inline"
      name="sync"
    />
  );
  const main = { ref: button, "aria-keyshortcuts": shortcutAria("sync") };
  if (sync.scope?.connected === false)
    return (
      <Button disabled variant="outline" className="bg-transparent">
        <IconCloudOff aria-hidden="true" />
        {status}
      </Button>
    );
  if (sync.needsRemote)
    return (
      <AddRemote trigger={<Button {...main} variant="outline" />} keys={keys} />
    );
  if (!sync.hasRemotes) return null;
  const canPush =
    pushTarget?.tip !== undefined &&
    push.canRun &&
    !sync.recoveryBusy &&
    !push.running &&
    !pull.pulling;
  const pullChanges =
    ready && !push.running && tracked ? sync.pullBranch : undefined;
  const pushChanges =
    canPush && pushTarget !== undefined
      ? () => push.push(pushTarget)
      : undefined;
  const fetch =
    pull.ready && !pull.pulling && !pull.fetchRunning
      ? () =>
          void pull.fetch(activeBranch).then((done) => {
            if (done) setFetched(true);
          })
      : undefined;
  const step = nextStep({
    pull,
    push,
    target: pushTarget,
    fetched: fetched === true,
    fetch,
    pullChanges,
    pushChanges,
  });
  const destination =
    upstream === undefined ? undefined : destinationName(upstream.destination);
  const menu = (
    <DropdownMenuContent
      align="start"
      className="max-h-(--available-height) w-fit min-w-52 max-w-[min(22rem,90vw)] overflow-y-auto"
    >
      <DropdownMenuItem disabled={fetch === undefined} onClick={fetch}>
        <IconRefresh aria-hidden="true" />
        <span className="flex-1">
          {pull.fetchFailed ? retryLabel : "Fetch"}
        </span>
        {pull.fetchedAt === undefined ? null : (
          <LastFetch
            at={pull.fetchedAt}
            upToDate={
              tracked &&
              !pull.fetchFailed &&
              upstream.ahead === 0 &&
              upstream.behind === 0
            }
          />
        )}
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
      {tracked ? (
        <DropdownMenuItem
          className="h-auto min-h-8 py-1 wrap-anywhere"
          disabled={
            pushChanges === undefined || sync.diverged || upstream.ahead === 0
          }
          onClick={pushChanges}
        >
          <IconArrowUp aria-hidden="true" />
          Push to {destination}
        </DropdownMenuItem>
      ) : (
        <PublishItems
          choices={publishes}
          onPublish={canPush ? (target) => push.push(target) : undefined}
        />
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
  const stale = pull.fetchFailed && step.label !== retryLabel;
  if (choosing && !sync.diverged)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={push.reviewTrigger}
          render={<Button {...main} variant="outline" />}
          aria-label={`Publish ${activeBranch}${stale ? staleLabel : ""}`}
        >
          {stale ? (
            <IconAlertTriangle aria-hidden="true" className="text-warning" />
          ) : (
            <IconCloudUp aria-hidden="true" />
          )}
          Publish
          {keys}
          <IconChevronDown aria-hidden="true" className="size-3.5" />
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    );
  if (choosing && upstream !== undefined)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={push.reviewTrigger}
          render={
            <Button
              {...main}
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
          {keys}
          <IconChevronDown aria-hidden="true" className="size-3.5" />
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    );
  return (
    <div className="flex shrink-0">
      <Button
        {...main}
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
        {keys}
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

function LastFetch({
  at,
  upToDate,
}: {
  readonly at: number;
  readonly upToDate: boolean;
}) {
  const age = ageLabel(at / 1_000, useNow()).replace("now", "just now");
  return (
    <span className="shrink-0 text-meta text-muted-foreground">
      {upToDate ? `Up to date · ${age}` : age}
    </span>
  );
}

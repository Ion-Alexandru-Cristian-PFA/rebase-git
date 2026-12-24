import {
  IconAlertTriangle,
  IconArrowBarToDown,
  IconArrowUp,
  IconChevronDown,
  IconCloudOff,
  IconCloudUp,
  IconGitFork,
  IconRefresh,
} from "@tabler/icons-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { useBriefFeedback } from "#web/features/clipboard/copy-pill.tsx";
import {
  type ProgressInPlace,
  useProgressInPlace,
} from "#web/features/notifications/action-toasts.ts";
import { AddRemote } from "#web/features/remote-sync/add-remote.tsx";
import {
  DivergedItems,
  DivergedLabel,
  divergedName,
} from "#web/features/remote-sync/diverged-items.tsx";
import { PublishItems } from "#web/features/remote-sync/publish-menu.tsx";
import type { Push } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  publishChoices,
} from "#web/features/remote-sync/push-target.ts";
import {
  nextStep,
  retryLabel,
  staleLabel,
} from "#web/features/remote-sync/sync-step.ts";
import { useBranchSync } from "#web/features/remote-sync/use-branch-sync.ts";
import type { Pull } from "#web/features/remote-sync/use-pull.ts";
import {
  ShortcutKeys,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { ageLabel, useNow } from "#web/lib/age-label.ts";
import { focusWasLost } from "#web/lib/focus.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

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
  const gone = upstream?.gone === true;
  const choosing = (sync.diverged || gone || publishes.length > 1) && !running;
  const [done, setDone] = useBriefFeedback<string>();
  const [pushProgress, setPushProgress] = useState<ProgressInPlace>();
  const [pullProgress, setPullProgress] = useState<ProgressInPlace>();
  const showing =
    (setProgress: typeof setPushProgress) =>
    (progress: ProgressInPlace | undefined) => {
      setProgress(progress);
      if (progress?.done !== undefined) setDone(progress.done);
    };
  useProgressInPlace("push", showing(setPushProgress));
  useProgressInPlace("pull", showing(setPullProgress));
  const progress = pull.pulling ? pullProgress : pushProgress;
  const cancel = !running
    ? undefined
    : (progress?.cancel ?? (push.stoppable ? push.stop : undefined));
  const shape =
    cancel !== undefined
      ? "cancel"
      : choosing
        ? "choice"
        : sync.needsRemote
          ? "remote"
          : "step";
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
    ready && !push.running && tracked && !sync.comparing
      ? sync.pullBranch
      : undefined;
  const pushChanges =
    canPush && pushTarget !== undefined
      ? () => push.push(pushTarget)
      : undefined;
  const fetch =
    pull.ready && !pull.pulling && !pull.fetchRunning
      ? () =>
          void pull.fetch(activeBranch).then((fetched) => {
            if (fetched)
              setDone(upstream === undefined ? "Fetched" : "Up to date");
          })
      : undefined;
  const step = nextStep({
    pull,
    push,
    target: pushTarget,
    percent: progress?.percent,
    done,
    fetch,
    pullChanges: pullChanges && (() => pullChanges()),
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
      {!tracked ? (
        <PublishItems
          choices={publishes}
          onPublish={canPush ? (target) => push.push(target) : undefined}
        />
      ) : sync.diverged && pushTarget !== undefined ? (
        <DivergedItems
          upstream={upstream}
          rewritten={sync.rewritten}
          onPull={pullChanges}
          onForcePush={
            canPush && upstream.remoteOid !== undefined
              ? () => push.requestForcePush(pushTarget)
              : undefined
          }
        />
      ) : (
        <>
          <DropdownMenuItem
            className="h-auto min-h-8 py-1 wrap-anywhere"
            disabled={pullChanges === undefined}
            onClick={() => pullChanges?.()}
          >
            <IconArrowBarToDown aria-hidden="true" />
            Pull from {destination}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="h-auto min-h-8 py-1 wrap-anywhere"
            disabled={pushChanges === undefined || upstream.ahead === 0}
            onClick={pushChanges}
          >
            <IconArrowUp aria-hidden="true" />
            Push to {destination}
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  );
  const stale = pull.fetchFailed && step.label !== retryLabel;
  if (choosing && !sync.diverged)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={push.reviewTrigger}
          render={<Button {...main} variant="outline" />}
          aria-label={`${gone ? `Remote branch of ${activeBranch} deleted` : `Publish ${activeBranch}`}${stale ? staleLabel : ""}`}
        >
          {stale ? (
            <IconAlertTriangle aria-hidden="true" className="text-warning" />
          ) : gone ? (
            <IconCloudOff aria-hidden="true" />
          ) : (
            <IconCloudUp aria-hidden="true" />
          )}
          {gone ? "Remote branch deleted" : "Publish"}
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
          aria-label={`${divergedName(upstream)}${stale ? staleLabel : ""}`}
        >
          {stale ? (
            <IconAlertTriangle aria-hidden="true" />
          ) : (
            <IconGitFork aria-hidden="true" />
          )}
          <DivergedLabel upstream={upstream} />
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
        {cancel === undefined ? keys : null}
      </Button>
      {cancel === undefined ? (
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
      ) : (
        <Button
          ref={push.reviewTrigger}
          aria-label={pull.pulling ? "Cancel pull" : "Cancel push"}
          className="rounded-l-none"
          onClick={cancel}
          variant="outline"
        >
          Cancel
        </Button>
      )}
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

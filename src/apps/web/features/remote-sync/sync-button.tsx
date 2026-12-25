import {
  IconAlertTriangle,
  IconArrowUp,
  IconChevronDown,
  IconCloudOff,
} from "@tabler/icons-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { useBriefFeedback } from "#web/features/clipboard/copy-pill.tsx";
import { type Listed, useCommands } from "#web/features/commands/commands.ts";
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
import type { Push } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  needsRemoteChoice,
  pushChoices,
  pushLabel,
  pushRemote,
} from "#web/features/remote-sync/push-target.ts";
import {
  nextStep,
  retryLabel,
  staleLabel,
} from "#web/features/remote-sync/sync-step.ts";
import { useBranchSync } from "#web/features/remote-sync/use-branch-sync.ts";
import type { Pull } from "#web/features/remote-sync/use-pull.ts";
import {
  shortcutAria,
  shortcutKeys,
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
  const gone = upstream?.gone === true;
  const undecided = sync.diverged && sync.strategy === undefined;
  const remoteOpen =
    pushTarget?.tip !== undefined && needsRemoteChoice(pushTarget);
  const choosing = (undecided || gone || remoteOpen) && !running;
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
  const main = { ref: button, "aria-keyshortcuts": shortcutAria("sync") };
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
  const forcePush =
    canPush &&
    pushTarget !== undefined &&
    pushTarget.upstream?.remoteOid !== undefined
      ? () => push.requestForcePush(pushTarget)
      : undefined;
  const fetch =
    pull.ready && !pull.pulling && !pull.fetchRunning
      ? () =>
          void pull.fetch(activeBranch).then((fetched) => {
            if (fetched)
              setDone(upstream === undefined ? "Fetched" : "Up to date");
          })
      : undefined;
  useCommands("sync", () => {
    const connected = sync.scope?.connected !== false;
    const command = (
      id: string,
      label: string,
      run: (() => void) | undefined,
      reason: string,
    ): Listed => ({
      id: `sync.${id}`,
      label,
      target:
        id === "fetch" || pushTarget === undefined
          ? undefined
          : JSON.stringify([
              pushTarget.branch,
              pushTarget.tip,
              pushLabel(pushTarget),
            ]),
      enabled: run !== undefined,
      ...(run === undefined ? { reason } : {}),
      takesFocus: false,
      run: run ?? (() => undefined),
    });
    if (!connected || (!sync.hasRemotes && !sync.needsRemote)) return [];
    const click = () => button.current?.click();
    if (sync.needsRemote)
      return [
        { ...command("remote", "Add remote…", click, ""), takesFocus: true },
      ];
    const busy = running ? "In progress" : "Unavailable";
    const detail = tracked ? destinationName(upstream.destination) : "";
    const main = !tracked
      ? gone
        ? undefined
        : "push"
      : upstream.behind > 0 || undecided
        ? "pull"
        : upstream.ahead > 0
          ? "push"
          : "fetch";
    const listed: readonly Listed[] = [
      command("fetch", "Fetch", fetch, busy),
      ...(!tracked
        ? pushTarget === undefined
          ? []
          : needsRemoteChoice(pushTarget)
            ? pushChoices(pushTarget).map((choice) =>
                command(
                  `push.${pushRemote(choice)}`,
                  pushLabel(choice),
                  canPush ? () => push.push(choice) : undefined,
                  busy,
                ),
              )
            : [command("push", pushLabel(pushTarget), pushChanges, busy)]
        : [
            ...(undecided && upstream.ahead > 0
              ? (["rebase", "merge"] as const).map((kind) => ({
                  ...command(
                    `pull.${kind}`,
                    `Pull and ${kind}`,
                    pullChanges && (() => pullChanges(kind)),
                    busy,
                  ),
                  detail,
                }))
              : [
                  {
                    ...command(
                      "pull",
                      undecided
                        ? "Pull…"
                        : sync.diverged
                          ? `Pull and ${sync.strategy}`
                          : "Pull",
                      undecided ? click : pullChanges && (() => pullChanges()),
                      busy,
                    ),
                    detail,
                    takesFocus: undecided,
                  },
                ]),
            {
              ...command(
                "push",
                "Push",
                upstream.ahead > 0 && upstream.behind === 0
                  ? pushChanges
                  : undefined,
                upstream.ahead === 0
                  ? "Nothing to push"
                  : upstream.behind > 0
                    ? "Pull first"
                    : busy,
              ),
              detail,
            },
            ...(sync.diverged && forcePush !== undefined
              ? [
                  {
                    ...command("forcePush", "Force push…", forcePush, busy),
                    detail,
                    takesFocus: true,
                    danger: true,
                  },
                ]
              : []),
          ]),
    ];
    return listed.map((action) =>
      action.id === `sync.${main}`
        ? { ...action, keys: shortcutKeys("sync") }
        : action,
    );
  });
  if (sync.scope?.connected === false)
    return (
      <Button disabled variant="outline" className="bg-transparent">
        <IconCloudOff aria-hidden="true" />
        {status}
      </Button>
    );
  if (sync.needsRemote)
    return <AddRemote trigger={<Button {...main} variant="outline" />} />;
  if (!sync.hasRemotes) return null;
  const step = nextStep({
    pull,
    push,
    target: pushTarget,
    strategy: sync.strategy,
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
      <DropdownMenuSeparator />
      {!tracked ? (
        pushTarget &&
        pushChoices(pushTarget).map((choice) => (
          <DropdownMenuItem
            key={pushLabel(choice)}
            className="h-auto min-h-7 py-1 wrap-anywhere"
            disabled={!canPush}
            onClick={() => push.push(choice)}
          >
            {pushLabel(choice)}
          </DropdownMenuItem>
        ))
      ) : sync.diverged && pushTarget !== undefined ? (
        <DivergedItems
          upstream={upstream}
          rewritten={sync.rewritten}
          onPull={pullChanges}
          onForcePush={forcePush}
        />
      ) : (
        <>
          <DropdownMenuItem
            className="h-auto min-h-7 py-1 wrap-anywhere"
            disabled={pullChanges === undefined}
            onClick={() => pullChanges?.()}
          >
            Pull from {destination}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="h-auto min-h-7 py-1 wrap-anywhere"
            disabled={pushChanges === undefined || upstream.ahead === 0}
            onClick={pushChanges}
          >
            Push to {destination}
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  );
  const stale = pull.fetchFailed && step.label !== retryLabel;
  if (choosing && !undecided)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={push.reviewTrigger}
          render={<Button {...main} variant="outline" />}
          aria-label={`${remoteOpen ? `Push ${activeBranch}` : `Remote branch of ${activeBranch} deleted`}${stale ? staleLabel : ""}`}
        >
          {stale ? (
            <IconAlertTriangle aria-hidden="true" className="text-warning" />
          ) : remoteOpen ? (
            <IconArrowUp aria-hidden="true" />
          ) : (
            <IconCloudOff aria-hidden="true" />
          )}
          {remoteOpen ? "Push" : "Remote branch deleted"}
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
            <Button {...main} variant="outline" className="tabular-nums" />
          }
          aria-label={`${divergedName(upstream)}${stale ? staleLabel : ""}`}
        >
          {stale ? (
            <IconAlertTriangle aria-hidden="true" className="text-warning" />
          ) : null}
          <DivergedLabel upstream={upstream} />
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
  const now = useNow();
  const age = now - at < 60_000 ? undefined : ageLabel(at / 1_000, now);
  const facts = [upToDate ? "Up to date" : undefined, age].filter(Boolean);
  return facts.length === 0 ? null : (
    <span className="shrink-0 text-meta text-muted-foreground">
      {facts.join(" · ")}
    </span>
  );
}

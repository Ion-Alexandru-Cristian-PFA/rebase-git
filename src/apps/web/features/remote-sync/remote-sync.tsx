import {
  IconArrowBarToDown,
  IconChevronDown,
  IconGitFork,
} from "@tabler/icons-react";
import { type ReactNode, type Ref, useEffect, useEffectEvent } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { ToolbarButton } from "#web/components/ui/toolbar-button.tsx";
import { useCommands } from "#web/features/commands/commands.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import {
  useOffersThatStillApply,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useOperationInProgress } from "#web/features/operation-recovery/use-operation.ts";
import { useScopedRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import { AddRemote } from "#web/features/remote-sync/add-remote.tsx";
import {
  DivergedItems,
  DivergedLabel,
  divergedName,
} from "#web/features/remote-sync/diverged-items.tsx";
import { ForcePushQuestion } from "#web/features/remote-sync/force-push-question.tsx";
import {
  type Push,
  PushButton,
  usePush,
} from "#web/features/remote-sync/push.tsx";
import type { PushUpstream } from "#web/features/remote-sync/push-target.ts";
import { SyncButton } from "#web/features/remote-sync/sync-button.tsx";
import { useBranchSync } from "#web/features/remote-sync/use-branch-sync.ts";
import {
  type Pull,
  type PullChoice,
  usePull,
} from "#web/features/remote-sync/use-pull.ts";
import { useStashList } from "#web/features/stashes/stashes.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function RemoteSync({
  children,
}: {
  readonly children: (actions: ReactNode) => ReactNode;
}) {
  const pull = usePull();
  const push = usePush(pull);
  const { refs } = useScopedRepositoryRefs();
  const scope = useRepositoryScope();
  const stashes = useStashList(scope);
  useOffersThatStillApply(
    refs && { refs, worktreePath: scope?.worktreePath, stashes },
  );
  const Sync = useNewUi() ? SyncButton : SyncActions;
  const toast = useStatusToast();
  const paused = useOperationInProgress() !== undefined;
  useCommands("sync", () =>
    paused && pull.ready && !pull.pulling && !pull.fetchRunning
      ? [
          {
            id: "sync.fetch",
            label: "Fetch",
            enabled: true,
            takesFocus: false,
            run: () =>
              void pull.fetch().then((fetched) => {
                if (fetched) toast.success("pull", "Fetched");
              }),
          },
        ]
      : [],
  );
  const skipped = pull.skippedWorktrees?.join("\n");
  const reportSkipped = useEffectEvent((paths: string) =>
    toast.warning(
      "settleBranches",
      "Skipped automatic worktree cleanup",
      paths,
    ),
  );
  useEffect(() => {
    if (skipped) reportSkipped(skipped);
  }, [skipped]);
  return (
    <>
      <ForcePushQuestion push={push} />
      {children(<Sync pull={pull} push={push} />)}
    </>
  );
}

const segment =
  "h-full rounded-none border-0 border-border border-l px-1.5 first:border-l-0 data-disabled:pointer-events-none data-disabled:opacity-40";

function SyncActions({
  pull,
  push,
}: {
  readonly pull: Pull;
  readonly push: Push;
}) {
  const {
    scope,
    activeBranch,
    incoming,
    pushTarget,
    recoveryBusy,
    diverged,
    rewritten,
    comparing,
    ready,
    needsRemote,
    pullBranch,
  } = useBranchSync(pull, push);
  const upstream = pushTarget?.upstream;
  return (
    <>
      {needsRemote ? (
        <AddRemote
          trigger={
            <ToolbarButton className="border-border px-2 [&_svg]:size-3.5" />
          }
        />
      ) : pushTarget && upstream && diverged ? (
        <DivergedMenu
          ref={push.reviewTrigger}
          upstream={upstream}
          rewritten={rewritten}
          disabled={recoveryBusy || pull.pulling || push.running}
          onPull={ready ? pullBranch : undefined}
          onForcePush={
            push.canRun && upstream.remoteOid !== undefined
              ? () => push.requestForcePush(pushTarget)
              : undefined
          }
        />
      ) : (
        <div className="flex h-7 shrink-0 items-center overflow-hidden rounded-control border border-border">
          {pull.available ? (
            <ToolbarButton
              aria-label={pullLabel(pull.pulling, incoming)}
              className={segment}
              disabled={!ready || comparing || activeBranch === undefined}
              focusableWhenDisabled
              onClick={() => pullBranch()}
            >
              <IconArrowBarToDown aria-hidden="true" className="size-3.5" />
              {pull.pulling || incoming === 0 ? null : (
                <span className="text-destructive tabular-nums">
                  {incoming}
                </span>
              )}
            </ToolbarButton>
          ) : null}
          {scope === undefined || pushTarget === undefined ? null : (
            <PushButton
              push={push}
              target={pushTarget}
              operationBusy={recoveryBusy}
              className={segment}
            />
          )}
        </div>
      )}
      <FetchStatus
        connected={scope?.connected !== false}
        failed={pull.fetchFailed}
        fetching={pull.fetching}
      />
    </>
  );
}

function DivergedMenu({
  ref,
  upstream,
  rewritten,
  disabled,
  onPull,
  onForcePush,
}: {
  readonly ref: Ref<HTMLButtonElement>;
  readonly upstream: PushUpstream;
  readonly rewritten: boolean;
  readonly disabled: boolean;
  readonly onPull: ((kind?: PullChoice["kind"]) => void) | undefined;
  readonly onForcePush: (() => void) | undefined;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={ref}
        render={
          <ToolbarButton className="border-border bg-warning-surface px-2 text-warning tabular-nums" />
        }
        aria-label={divergedName(upstream)}
        disabled={disabled || (!onPull && !onForcePush)}
      >
        <IconGitFork aria-hidden="true" className="size-3.5" />
        <DivergedLabel upstream={upstream} />
        <IconChevronDown aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-fit min-w-52 max-w-[min(22rem,90vw)]">
        <DivergedItems
          upstream={upstream}
          rewritten={rewritten}
          onPull={onPull}
          onForcePush={onForcePush}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FetchStatus({
  connected,
  fetching,
  failed,
}: {
  readonly connected: boolean;
  readonly fetching: boolean;
  readonly failed: boolean;
}) {
  const { status } = useEnvironment().status;
  if (fetching || (connected && !failed)) return null;
  return (
    <span className="text-meta text-destructive" role="status">
      {connected ? "Fetch failed" : status}
    </span>
  );
}

function pullLabel(pulling: boolean, incoming: number) {
  if (pulling) return "Pulling";
  if (incoming === 0) return "Pull";
  return `Pull ${incoming} incoming ${incoming === 1 ? "commit" : "commits"}`;
}

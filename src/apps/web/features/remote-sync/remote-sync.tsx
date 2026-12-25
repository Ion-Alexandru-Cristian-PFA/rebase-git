import { type ReactNode, useEffect, useEffectEvent } from "react";
import { useCommands } from "#web/features/commands/commands.ts";
import {
  useOffersThatStillApply,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useOperationInProgress } from "#web/features/operation-recovery/use-operation.ts";
import { useScopedRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import { ForcePushQuestion } from "#web/features/remote-sync/force-push-question.tsx";
import { usePush } from "#web/features/remote-sync/push.tsx";
import { SyncButton } from "#web/features/remote-sync/sync-button.tsx";
import { usePull } from "#web/features/remote-sync/use-pull.ts";
import { useStashList } from "#web/features/stashes/stashes.ts";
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
      {children(<SyncButton pull={pull} push={push} />)}
    </>
  );
}

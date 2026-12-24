import { useWorktreeOperation } from "#web/features/operation-recovery/use-operation.ts";
import {
  isUnborn,
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { useRemoteOnlyCommits } from "#web/features/remote-sync/force-push-question.tsx";
import type { Push } from "#web/features/remote-sync/push.tsx";
import { resolvePushTarget } from "#web/features/remote-sync/push-target.ts";
import type { Pull, PullChoice } from "#web/features/remote-sync/use-pull.ts";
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
  const tracked = upstream !== undefined && !upstream.gone;
  const remoteOid =
    tracked && upstream.behind > 0 ? upstream.remoteOid : undefined;
  const remoteOnly = useRemoteOnlyCommits(
    pushTarget?.tip === undefined || remoteOid === undefined
      ? undefined
      : { branch: pushTarget.branch, tip: pushTarget.tip, remoteOid },
  );
  const rewritten =
    remoteOid !== undefined && remoteOnly.data?.leftByBranch === true;
  const pullBranch = (kind?: PullChoice["kind"]) => {
    if (push.review !== null && !push.running) push.cancel();
    if (activeBranch === undefined) return;
    if (kind === undefined || remoteOid === undefined)
      void pull.pull(activeBranch);
    else void pull.pullAs(activeBranch, { kind, upstream: remoteOid });
  };
  return {
    scope,
    activeBranch,
    incoming,
    pushTarget,
    recoveryBusy,
    rewritten,
    comparing: remoteOid !== undefined && remoteOnly.isPending,
    diverged:
      tracked && upstream.behind > 0 && (upstream.ahead > 0 || rewritten),
    ready: pull.canRun && pull.ready && !recoveryBusy && !pull.pulling,
    hasRemotes: (refs?.remoteProviders?.length ?? 0) > 0,
    needsRemote: refs?.remoteProviders?.length === 0,
    pullBranch,
  };
}

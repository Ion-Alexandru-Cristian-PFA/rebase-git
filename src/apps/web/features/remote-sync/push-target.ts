import type { RouteFailure } from "#contracts/environment-connection/environment-route.contract.ts";
import type {
  PushBranch,
  PushDestination,
  PushRejected,
  RepositoryPushApi,
} from "#contracts/repository-push/repository-push.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type FailureMessages,
  gitMessage,
} from "#web/platform/query/request-failure.ts";
import type { CommandInput } from "#web/platform/query/use-command.ts";

export type PushRequest = CommandInput<typeof RepositoryPushApi.push>;

export interface ForcePushReview {
  readonly branch: string;
  readonly sourceOid: string;
  readonly destination: PushDestination;
  readonly expectedOid: string;
  readonly removed: number;
}

export interface PushUpstream {
  readonly destination: PushDestination;
  readonly ahead: number;
  readonly behind: number;
  readonly gone: boolean;
  readonly remoteOid?: string;
}

export interface PushTarget {
  readonly branch: string;
  readonly tip: string | undefined;
  readonly remotes: readonly string[];
  readonly upstream?: PushUpstream;
}

export function resolvePushTarget(
  refs: RepositoryRefs | undefined,
  branch: string | undefined,
): PushTarget | undefined {
  if (refs === undefined || branch === undefined) return undefined;
  const remotes = (refs.remoteProviders ?? []).map(({ remote }) => remote);
  if (remotes.length === 0) return undefined;
  const local = refs.branches.find((candidate) => candidate.name === branch);
  if (local === undefined && refs.truncated.branches) return undefined;
  const tip = local?.target;
  const upstream = local?.upstream;
  const destination =
    upstream === undefined ? undefined : splitUpstream(upstream.name, remotes);
  if (upstream === undefined || destination === undefined)
    return { branch, tip, remotes };
  const remoteOid = refs.remoteBranches.find(
    (candidate) => `${candidate.remote}/${candidate.name}` === upstream.name,
  )?.target;
  return {
    branch,
    tip,
    remotes,
    upstream: {
      destination,
      ahead: upstream.ahead ?? 0,
      behind: upstream.behind ?? 0,
      gone: upstream.gone,
      ...(remoteOid === undefined ? {} : { remoteOid }),
    },
  };
}

function pushDestination({
  branch,
  remotes,
  upstream,
}: PushTarget): PushDestination | undefined {
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  return (
    upstream?.destination ??
    (remote === undefined ? undefined : { remote, branch })
  );
}

export function publishChoices(
  target: PushTarget,
): readonly [PushTarget, ...PushTarget[]] {
  if (target.upstream !== undefined) return [target];
  const main = pushDestination(target)?.remote;
  const others = target.remotes.filter((remote) => remote !== main);
  return [
    { ...target, remotes: main === undefined ? [] : [main] },
    ...others.map((remote) => ({ ...target, remotes: [remote] })),
  ];
}

export function asksToPublish(target: PushTarget) {
  return target.upstream?.gone === true || publishChoices(target).length > 1;
}

export function publishLabel(target: PushTarget) {
  const destination = pushDestination(target);
  return destination === undefined
    ? `Publish ${target.branch}`
    : `Publish to ${destinationName(destination)}`;
}

export function sameDestination(left: PushTarget, right: PushTarget) {
  const from = pushDestination(left);
  const to = pushDestination(right);
  return from?.remote === to?.remote && from?.branch === to?.branch;
}

export function destinationName({ remote, branch }: PushDestination) {
  return `${remote}/${branch}`;
}

function splitUpstream(
  name: string,
  remotes: readonly string[],
): PushDestination | undefined {
  const remote = remotes
    .filter((candidate) => name.startsWith(`${candidate}/`))
    .sort((left, right) => right.length - left.length)[0];
  return remote === undefined
    ? undefined
    : { remote, branch: name.slice(remote.length + 1) };
}

export function forcePushReview(
  target: PushTarget,
  sourceOid: string | undefined,
): ForcePushReview | undefined {
  const upstream = target.upstream;
  if (
    sourceOid === undefined ||
    upstream?.remoteOid === undefined ||
    upstream.gone ||
    upstream.behind === 0
  )
    return undefined;
  return {
    branch: target.branch,
    sourceOid,
    destination: upstream.destination,
    expectedOid: upstream.remoteOid,
    removed: upstream.behind,
  };
}

export function fastForwardRequest(
  target: PushTarget,
): PushRequest | undefined {
  const destination = pushDestination(target);
  if (destination === undefined || target.tip === undefined) return undefined;
  return {
    branch: target.branch,
    destination,
    setUpstream: target.upstream === undefined,
    mode: { _tag: "FastForward", sourceOid: target.tip },
  };
}

export function forcePushRequest(review: ForcePushReview): PushRequest {
  return {
    branch: review.branch,
    destination: review.destination,
    setUpstream: false,
    mode: {
      _tag: "ForceWithLease",
      sourceOid: review.sourceOid,
      expectedOid: review.expectedOid,
    },
  };
}

type PushSummary = Pick<PushBranch, "mode">;

export function describeProgress({ mode }: PushSummary) {
  return mode._tag === "ForceWithLease" ? "Force pushing" : "Pushing";
}

export function pushedVerb({
  mode,
  setUpstream,
}: Pick<PushRequest, "mode" | "setUpstream">) {
  if (mode._tag === "ForceWithLease") return "Force pushed";
  return setUpstream ? "Published" : "Pushed";
}

export function describePushed(request: PushRequest) {
  return `${pushedVerb(request)} ${request.branch} to ${destinationName(request.destination)}`;
}

export function pushFailureMessages(
  branch: string,
): FailureMessages<RouteFailure<typeof RepositoryPushApi.push>> {
  return {
    PushRejected: (failure) => describePushRejection(failure, branch),
  };
}

export function remoteMoved(
  failure: RouteFailure<typeof RepositoryPushApi.push> | undefined,
) {
  return (
    failure?._tag === "PushRejected" &&
    (failure.reason === "NonFastForward" || failure.reason === "LeaseRejected")
  );
}

export const remoteProblems = {
  Authentication: "The remote rejected the credentials.",
  Network: "Can't reach the remote.",
  RemoteMissing: "The remote doesn't exist.",
} as const;

function describePushRejection(
  { reason, detail }: PushRejected,
  branch: string,
) {
  switch (reason) {
    case "NonFastForward":
      return `The remote has commits ${branch} doesn't have.`;
    case "LeaseRejected":
      return `The remote branch of ${branch} moved since your last fetch.`;
    case "SourceMoved":
      return "Your branch changed since you reviewed it. Nothing was pushed.";
    case "HookDeclined":
      return gitMessage(detail, "The remote rejected the push.");
    case "Authentication":
    case "Network":
    case "RemoteMissing":
      return remoteProblems[reason];
    default:
      return gitMessage(detail);
  }
}

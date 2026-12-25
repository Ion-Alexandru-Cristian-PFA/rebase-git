import {
  IconArrowBarToDown,
  IconArrowUp,
  IconCheck,
  IconRefresh,
  type TablerIcon,
} from "@tabler/icons-react";
import type { DivergedPull } from "#contracts/repository-pull/repository-pull.contract.ts";
import type { Push } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  type PushTarget,
  pushLabel,
} from "#web/features/remote-sync/push-target.ts";
import type { Pull } from "#web/features/remote-sync/use-pull.ts";

export const retryLabel = "Retry fetch";
export const staleLabel = ", last fetch failed";

interface SyncStep {
  readonly label: string;
  readonly Icon: TablerIcon;
  readonly count?: number | string;
  readonly describe?: string;
  readonly run?: (() => void) | undefined;
}

export function nextStep({
  pull,
  push,
  target,
  strategy,
  percent,
  done,
  fetch,
  pullChanges,
  pushChanges,
}: {
  readonly pull: Pull;
  readonly push: Push;
  readonly target: PushTarget | undefined;
  readonly strategy: DivergedPull | undefined;
  readonly percent: number | undefined;
  readonly done: string | undefined;
  readonly fetch: (() => void) | undefined;
  readonly pullChanges: (() => void) | undefined;
  readonly pushChanges: (() => void) | undefined;
}): SyncStep {
  const measured =
    percent === undefined ? {} : { count: `${Math.round(percent)}%` };
  if (pull.pulling)
    return { label: "Pulling", Icon: IconArrowBarToDown, ...measured };
  if (push.checking) return { label: "Checking", Icon: IconRefresh };
  if (push.running) return { label: "Pushing", Icon: IconArrowUp, ...measured };
  if (pull.fetchRunning) return { label: "Fetching", Icon: IconRefresh };
  const upstream = target?.upstream;
  if (target !== undefined && upstream === undefined)
    return {
      label: "Push",
      Icon: IconArrowUp,
      describe: pushLabel(target),
      run: pushChanges,
    };
  if (
    upstream !== undefined &&
    upstream.behind > 0 &&
    upstream.ahead > 0 &&
    strategy !== undefined
  )
    return {
      label: "Pull",
      Icon: IconArrowBarToDown,
      count: upstream.behind,
      describe: `Pull ${commits(upstream.behind)} from ${destinationName(upstream.destination)} and ${strategy}`,
      run: pullChanges,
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
  if (pull.fetchFailed)
    return {
      label: retryLabel,
      Icon: IconRefresh,
      describe: `${retryLabel}${staleLabel}`,
      run: fetch,
    };
  return done === undefined
    ? { label: "Fetch", Icon: IconRefresh, run: fetch }
    : { label: done, Icon: IconCheck, run: fetch };
}

function commits(count: number) {
  return `${count} ${count === 1 ? "commit" : "commits"}`;
}

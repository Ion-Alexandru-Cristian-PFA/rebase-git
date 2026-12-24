import {
  IconArrowBarToDown,
  IconArrowUp,
  IconCheck,
  IconCloudUp,
  IconRefresh,
  type TablerIcon,
} from "@tabler/icons-react";
import type { Push } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  type PushTarget,
  publishLabel,
} from "#web/features/remote-sync/push-target.ts";
import type { Pull } from "#web/features/remote-sync/use-pull.ts";

export const retryLabel = "Retry fetch";
export const staleLabel = ", last fetch failed";

interface SyncStep {
  readonly label: string;
  readonly Icon: TablerIcon;
  readonly count?: number;
  readonly describe?: string;
  readonly run?: (() => void) | undefined;
}

export function nextStep({
  pull,
  push,
  target,
  fetched,
  fetch,
  pullChanges,
  pushChanges,
}: {
  readonly pull: Pull;
  readonly push: Push;
  readonly target: PushTarget | undefined;
  readonly fetched: boolean;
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
  if (pull.fetchFailed)
    return {
      label: retryLabel,
      Icon: IconRefresh,
      describe: `${retryLabel}${staleLabel}`,
      run: fetch,
    };
  return fetched
    ? {
        label: upstream === undefined ? "Fetched" : "Up to date",
        Icon: IconCheck,
        run: fetch,
      }
    : { label: "Fetch", Icon: IconRefresh, run: fetch };
}

function commits(count: number) {
  return `${count} ${count === 1 ? "commit" : "commits"}`;
}

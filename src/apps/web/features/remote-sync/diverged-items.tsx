import {
  IconArrowBarToDown,
  IconArrowBarUp,
  IconArrowUp,
} from "@tabler/icons-react";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "#web/components/ui/dropdown-menu.tsx";
import {
  destinationName,
  type PushUpstream,
} from "#web/features/remote-sync/push-target.ts";
import type { PullChoice } from "#web/features/remote-sync/use-pull.ts";

const item = "h-auto min-h-8 py-1 wrap-anywhere";

export const divergedName = ({ ahead, behind, destination }: PushUpstream) =>
  ahead === 0
    ? `${behind} behind ${destinationName(destination)}`
    : `Diverged from ${destinationName(destination)}, ${ahead} ahead and ${behind} behind`;

export function DivergedLabel({
  upstream: { ahead, behind },
}: {
  readonly upstream: PushUpstream;
}) {
  return (
    <>
      {ahead === 0 ? "Behind" : "Diverged"}
      <span className="flex items-center gap-0.5">
        <IconArrowBarToDown aria-hidden="true" className="size-3.5" />
        {behind}
      </span>
      {ahead === 0 ? null : (
        <span className="flex items-center gap-0.5">
          <IconArrowUp aria-hidden="true" className="size-3.5" />
          {ahead}
        </span>
      )}
    </>
  );
}

export function DivergedItems({
  upstream,
  rewritten,
  onPull,
  onForcePush,
}: {
  readonly upstream: PushUpstream;
  readonly rewritten: boolean;
  readonly onPull: ((kind?: PullChoice["kind"]) => void) | undefined;
  readonly onForcePush: (() => void) | undefined;
}) {
  const pulls =
    upstream.ahead === 0 ? (
      <DropdownMenuItem
        className={item}
        disabled={onPull === undefined}
        onClick={() => onPull?.()}
      >
        <IconArrowBarToDown aria-hidden="true" />
        Pull from {destinationName(upstream.destination)}
      </DropdownMenuItem>
    ) : (
      <>
        <DropdownMenuItem
          disabled={onPull === undefined}
          onClick={() => onPull?.("rebase")}
        >
          <IconArrowBarToDown aria-hidden="true" />
          Pull and rebase
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={onPull === undefined}
          onClick={() => onPull?.("merge")}
        >
          <IconArrowBarToDown aria-hidden="true" />
          Pull and merge
        </DropdownMenuItem>
      </>
    );
  const forcePush = (
    <DropdownMenuItem
      className="text-destructive data-highlighted:text-destructive"
      disabled={onForcePush === undefined}
      onClick={onForcePush}
    >
      <IconArrowBarUp aria-hidden="true" />
      Force push…
    </DropdownMenuItem>
  );
  return (
    <>
      {rewritten ? forcePush : pulls}
      <DropdownMenuSeparator />
      {rewritten ? pulls : forcePush}
    </>
  );
}

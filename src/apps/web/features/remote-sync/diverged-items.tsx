import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";
import { DropdownMenuItem } from "#web/components/ui/dropdown-menu.tsx";
import {
  destinationName,
  type PushUpstream,
} from "#web/features/remote-sync/push-target.ts";
import type { PullChoice } from "#web/features/remote-sync/use-pull.ts";

const item = "h-auto min-h-7 py-1 wrap-anywhere";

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
      <span className="flex items-center gap-0.5">
        <IconArrowDown aria-hidden="true" className="size-3.5" />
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
        Pull from {destinationName(upstream.destination)}
      </DropdownMenuItem>
    ) : (
      <>
        <DropdownMenuItem
          disabled={onPull === undefined}
          onClick={() => onPull?.("rebase")}
        >
          Pull and rebase
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={onPull === undefined}
          onClick={() => onPull?.("merge")}
        >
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
      Force push…
    </DropdownMenuItem>
  );
  return (
    <>
      {upstream.ahead === 0 ? null : (
        <p className="px-2 py-1 text-meta text-muted-foreground wrap-anywhere">
          {destinationName(upstream.destination)}
        </p>
      )}
      {rewritten ? forcePush : pulls}
      {rewritten ? pulls : forcePush}
    </>
  );
}

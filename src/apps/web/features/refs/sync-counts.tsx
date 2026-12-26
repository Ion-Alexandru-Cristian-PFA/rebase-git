import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";
import type { BranchUpstream } from "#contracts/repository-refs/repository-refs.contract.ts";
import { compactCount } from "#web/lib/compact-count.ts";

export function SyncCounts({
  upstream: { ahead = 0, behind = 0, gone },
}: {
  readonly upstream: BranchUpstream;
}) {
  if (gone || (ahead === 0 && behind === 0)) return null;
  return (
    <span className="flex items-center gap-1.5 tabular-nums">
      {behind > 0 ? (
        <span
          aria-label={`${behind} commits to pull`}
          className="flex items-center"
          role="img"
        >
          <IconArrowDown aria-hidden="true" className="size-3" />
          {compactCount(behind)}
        </span>
      ) : null}
      {ahead > 0 ? (
        <span
          aria-label={`${ahead} commits to push`}
          className="flex items-center"
          role="img"
        >
          <IconArrowUp aria-hidden="true" className="size-3" />
          {compactCount(ahead)}
        </span>
      ) : null}
    </span>
  );
}

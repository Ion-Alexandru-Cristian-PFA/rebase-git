import type { SelectedLineRange } from "@pierre/diffs";
import {
  IconChevronDown,
  IconChevronsDown,
  IconChevronsUp,
  IconChevronUp,
} from "@tabler/icons-react";
import { useRef } from "react";
import { Button } from "#web/components/ui/button.tsx";
import type { RevealRange } from "#web/features/file-diff/diff-content.tsx";
import { shortcutAria } from "#web/features/shortcuts/shortcuts.tsx";

export type FileBeside = (
  step: 1 | -1,
) => { readonly path: string; readonly open: () => void } | undefined;

export function useRangeReveal() {
  const shown = useRef<RevealRange>(undefined);
  const pending = useRef<SelectedLineRange | null>(null);
  const reveal = (range: SelectedLineRange) => {
    pending.current = shown.current?.(range) ? null : range;
  };
  return {
    reveal,
    onRender: (revealIn: RevealRange, wanted?: SelectedLineRange | null) => {
      shown.current = revealIn;
      if (wanted != null) pending.current = wanted;
      if (pending.current !== null) reveal(pending.current);
    },
  };
}

export function HunkStepper({
  count,
  current,
  fileBeside,
  onStep,
}: {
  readonly count: number;
  readonly current: number | null;
  readonly fileBeside: FileBeside | undefined;
  readonly onStep: (step: 1 | -1) => void;
}) {
  const above = current === 0 && fileBeside?.(-1) !== undefined;
  const below = current === count - 1 && fileBeside?.(1) !== undefined;
  return (
    <fieldset aria-label="Hunks" className="flex items-center">
      <Button
        size="icon-xs"
        variant="ghost"
        aria-keyshortcuts={shortcutAria("previous")}
        aria-label={`Previous hunk${above ? ", in the previous file" : ""}`}
        disabled={current === 0 && !above}
        onClick={() => onStep(-1)}
      >
        {above ? <IconChevronsUp /> : <IconChevronUp />}
      </Button>
      <span
        className="px-0.5 text-center text-meta tabular-nums whitespace-nowrap text-muted-foreground"
        style={{ minWidth: `${6 + 2 * `${count}`.length}ch` }}
      >
        {current === null ? (
          `${count} ${count === 1 ? "hunk" : "hunks"}`
        ) : (
          <>
            <span aria-hidden="true">{`Hunk ${current + 1}/${count}`}</span>
            <span className="sr-only">{`Hunk ${current + 1} of ${count}`}</span>
          </>
        )}
      </span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-keyshortcuts={shortcutAria("next")}
        aria-label={`Next hunk${below ? ", in the next file" : ""}`}
        disabled={current === count - 1 && !below}
        onClick={() => onStep(1)}
      >
        {below ? <IconChevronsDown /> : <IconChevronDown />}
      </Button>
    </fieldset>
  );
}

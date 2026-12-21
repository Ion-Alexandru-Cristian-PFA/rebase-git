import { useEffect, useEffectEvent, useRef } from "react";
import { z } from "zod";
import { DiscardedChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import { useStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const Discard = z.object({
  discarded: DiscardedChanges,
  paths: z.array(z.string()).readonly(),
  lines: z.boolean(),
});
export type Discard = z.infer<typeof Discard>;
const Discards = z.array(Discard).readonly();

export type RestoreOutcome = "Restored" | "Changed" | "Failed";

export interface DiscardNotice {
  readonly title: string;
  readonly undo: () => void;
}

const forThisSession = { session: true };

export function useDiscardUndo(
  worktreeKey: string,
  restore: (discarded: DiscardedChanges) => Promise<RestoreOutcome>,
  active: boolean,
) {
  const store = useStoredStore(
    `rebase:discards:v1:${worktreeKey}`,
    decodeDiscards,
    forThisSession,
  );
  const discards = useStore(store);
  const restoring = useRef<Discard[]>([]);
  const drain = async () => {
    for (
      let next = restoring.current[0];
      next !== undefined;
      next = restoring.current[0]
    ) {
      const outcome = await restore(next.discarded);
      if (outcome === "Failed") {
        store.set([...store.getSnapshot(), ...restoring.current.toReversed()]);
        restoring.current = [];
        return;
      }
      restoring.current.shift();
      if (outcome === "Changed") store.set([next, ...store.getSnapshot()]);
    }
  };
  const undo = () => {
    const newest = store.getSnapshot().at(-1);
    if (newest === undefined) return;
    store.set(store.getSnapshot().slice(0, -1));
    restoring.current.push(newest);
    if (restoring.current.length === 1) void drain();
  };
  useUndoKey(active && discards.length > 0, undo);
  return {
    notice:
      discards.length === 0
        ? null
        : ({ title: discardTitle(discards), undo } satisfies DiscardNotice),
    add: (discard: Discard) => store.set([...store.getSnapshot(), discard]),
  };
}

function decodeDiscards(saved: unknown): readonly Discard[] {
  const discards = Discards.safeParse(saved);
  return discards.success ? discards.data : [];
}

function useUndoKey(enabled: boolean, undo: () => void) {
  const onUndo = useEffectEvent(undo);
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== "z" ||
        editing(event.target)
      )
        return;
      event.preventDefault();
      onUndo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}

function editing(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input, textarea, select") !== null)
  );
}

function discardTitle(discards: readonly Discard[]) {
  const paths = new Set(discards.flatMap((discard) => discard.paths));
  const [only] = paths;
  if (paths.size !== 1 || only === undefined)
    return `Discarded ${paths.size} files`;
  return discards.every((discard) => discard.lines)
    ? `Discarded lines in ${fileName(only)}`
    : `Discarded ${fileName(only)}`;
}

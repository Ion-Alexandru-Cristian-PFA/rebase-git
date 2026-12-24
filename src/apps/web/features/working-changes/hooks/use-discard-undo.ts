import { useEffect, useEffectEvent } from "react";
import { z } from "zod";
import { DiscardedChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import { createStore, type Store } from "#web/platform/store/store.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const Discard = z.object({
  discarded: DiscardedChanges,
  paths: z.array(z.string()).readonly(),
  lines: z.boolean(),
  at: z.number(),
});
type Discard = z.infer<typeof Discard>;
const Discards = z.array(Discard).readonly();

const keptMilliseconds = 7 * 24 * 60 * 60 * 1_000;

type RestoreOutcome = "Restored" | "Changed" | "Gone" | "Failed";

export interface DiscardNotice {
  readonly title: string;
  readonly undo: () => void;
  readonly blocked: string | undefined;
}

interface DiscardHistory {
  readonly discards: Store<readonly Discard[]>;
  readonly restoring: Store<readonly Discard[]>;
}

const histories = new Map<string, DiscardHistory>();

export function useDiscardUndo(
  worktreeKey: string,
  checkout: string | undefined,
  restore: (discarded: DiscardedChanges) => Promise<RestoreOutcome>,
  active: boolean,
  blocked: string | undefined,
) {
  const { discards, restoring } = discardHistory(worktreeKey);
  const here = (discard: Discard) => discard.discarded.checkout === checkout;
  const offered = notRestoring(useStore(discards), useStore(restoring)).filter(
    here,
  );
  const drain = async () => {
    for (
      let next = restoring.getSnapshot()[0];
      next !== undefined;
      next = restoring.getSnapshot()[0]
    ) {
      const outcome = await restore(next.discarded);
      if (outcome === "Failed") return restoring.set([]);
      const others = notRestoring(discards.getSnapshot(), [next]);
      discards.set(outcome === "Changed" ? [next, ...others] : others);
      restoring.set(restoring.getSnapshot().slice(1));
    }
  };
  const undo = () => {
    const queue = restoring.getSnapshot();
    const newest = notRestoring(discards.getSnapshot(), queue).findLast(here);
    if (newest === undefined) return;
    restoring.set([...queue, newest]);
    if (queue.length === 0) void drain();
  };
  const next = offered.at(-1);
  useUndoKey(active && next !== undefined && blocked === undefined, undo);
  return {
    notice:
      next === undefined
        ? null
        : ({
            title: discardTitle(next),
            undo,
            blocked,
          } satisfies DiscardNotice),
    add: (discard: Omit<Discard, "at">) =>
      discards.set(
        recent([...discards.getSnapshot(), { ...discard, at: Date.now() }]),
      ),
  };
}

function discardHistory(worktreeKey: string) {
  const existing = histories.get(worktreeKey);
  if (existing !== undefined) return existing;
  const history: DiscardHistory = {
    discards: createStoredStore(
      `rebase:discards:v1:${worktreeKey}`,
      decodeDiscards,
      { followOtherWindows: true },
    ),
    restoring: createStore<readonly Discard[]>([]),
  };
  histories.set(worktreeKey, history);
  return history;
}

function notRestoring(
  discards: readonly Discard[],
  restoring: readonly Discard[],
) {
  return discards.filter(
    (discard) => !restoring.some(({ at }) => at === discard.at),
  );
}

function recent(discards: readonly Discard[]) {
  const oldest = Date.now() - keptMilliseconds;
  return discards.filter(({ at }) => at > oldest);
}

function decodeDiscards(saved: unknown): readonly Discard[] {
  const discards = Discards.safeParse(saved);
  return discards.success ? recent(discards.data) : [];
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

function discardTitle({ paths, lines }: Discard) {
  const [only] = paths;
  if (paths.length !== 1 || only === undefined)
    return `Discarded ${paths.length} files`;
  return lines
    ? `Discarded lines in ${fileName(only)}`
    : `Discarded ${fileName(only)}`;
}

import { z } from "zod";
import {
  DiscardedChanges,
  type RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import { useUndoKey } from "#web/features/notifications/undo.ts";
import { createStore, type Store } from "#web/platform/store/store.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const Discard = z.object({
  discarded: DiscardedChanges,
  paths: z.array(z.string()).readonly(),
  lines: z.boolean(),
  at: z.number(),
  dismissed: z.boolean().optional(),
});
type Discard = z.infer<typeof Discard>;
const Discards = z.array(Discard).readonly();

const keptMilliseconds = 7 * 24 * 60 * 60 * 1_000;

type RestoreOutcome = "Restored" | "Changed" | "Gone" | "Failed";

export interface DiscardNotice {
  readonly title: string;
  readonly undo: () => void;
  readonly dismiss: () => void;
  readonly last: boolean;
  readonly blocked: string | undefined;
}

interface DiscardHistory {
  readonly discards: Store<readonly Discard[]>;
  readonly restoring: Store<readonly Discard[]>;
  readonly sinceOtherWrite: Store<ReadonlyMap<number, string | null>>;
}

const histories = new Map<string, DiscardHistory>();

export function useDiscardUndo(
  worktreeKey: string,
  now: Pick<RepositoryChanges, "head" | "checkout"> | undefined,
  restore: (discard: Discard) => Promise<RestoreOutcome>,
  inWorktree: boolean,
  blocked: string | undefined,
) {
  const { discards, restoring, sinceOtherWrite } = discardHistory(worktreeKey);
  const here = (discard: Discard) =>
    discard.discarded.checkout === now?.checkout;
  const offered = notRestoring(useStore(discards), useStore(restoring)).filter(
    here,
  );
  const drain = async () => {
    for (
      let next = restoring.getSnapshot()[0];
      next !== undefined;
      next = restoring.getSnapshot()[0]
    ) {
      const outcome = await restore(next);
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
  const heads = useStore(sinceOtherWrite);
  const last = next !== undefined && heads.get(next.at) === now?.head;
  useUndoKey(
    inWorktree && last && blocked === undefined ? next.at : undefined,
    undo,
    next && discardTitle("Discarded", next),
  );
  return {
    notice:
      next === undefined || next.dismissed
        ? null
        : ({
            title: discardTitle("Discarded", next),
            undo,
            dismiss: () =>
              discards.set(
                discards
                  .getSnapshot()
                  .map((discard) =>
                    here(discard) ? { ...discard, dismissed: true } : discard,
                  ),
              ),
            last,
            blocked,
          } satisfies DiscardNotice),
    add: (discard: Omit<Discard, "at">, head: string | null) => {
      const at = Date.now();
      discards.set(recent([...discards.getSnapshot(), { ...discard, at }]));
      sinceOtherWrite.set(new Map(sinceOtherWrite.getSnapshot()).set(at, head));
    },
    otherWrite: () => sinceOtherWrite.set(new Map()),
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
    sinceOtherWrite: createStore<ReadonlyMap<number, string | null>>(new Map()),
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

export function discardTitle(done: string, { paths, lines }: Discard) {
  const [only] = paths;
  if (paths.length !== 1 || only === undefined)
    return `${done} ${paths.length} files`;
  return lines
    ? `${done} lines in ${fileName(only)}`
    : `${done} ${fileName(only)}`;
}

import { useEffect, useState, useSyncExternalStore } from "react";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

const none: ReadonlyMap<string, number> = new Map();
const datedCommits = 1_000;

const noSubscription = () => () => undefined;

export type WatchedHistory = Pick<
  RepositoryHistory,
  "ask" | "getSnapshot" | "subscribe"
>;

export function useHistoryProgress(history: WatchedHistory | undefined) {
  return useSyncExternalStore(history?.subscribe ?? noSubscription, () => {
    if (history === undefined) return undefined;
    const { status, synchronization } = history.getSnapshot();
    return `${status} ${synchronization}`;
  });
}

export function useCommitDates(
  history: WatchedHistory | undefined,
  oids: readonly string[],
): ReadonlyMap<string, number> {
  const [seconds, setSeconds] = useState(none);
  const wanted = [...new Set(oids)].slice(0, datedCommits).join(" ");
  const progress = useHistoryProgress(history);
  useEffect(() => {
    if (history === undefined || progress === undefined || wanted === "")
      return;
    const controller = new AbortController();
    history
      .ask({ _tag: "Commits", oids: wanted.split(" ") }, controller.signal)
      .then((commits) =>
        setSeconds(
          new Map(
            commits.map(({ oid, committer }) => [
              oid,
              committer.timestampSeconds,
            ]),
          ),
        ),
      )
      .catch(() => undefined);
    return () => controller.abort();
  }, [history, wanted, progress]);
  return seconds;
}

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { graphRowHeight } from "#web/features/commit-graph/layout/graph-geometry.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type {
  HistoryFailure,
  HistoryRow,
  HistoryRows,
} from "#web/features/repository-history/history-worker-protocol.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

const margin = 200;
const prefetch = 100;

export interface GraphRowsAnswer {
  readonly history: RepositoryHistory;
  readonly key: string;
  readonly scope: HistoryScopeQuery;
  readonly revision: number;
  readonly served: number;
  readonly total: number;
  readonly start: number;
  readonly end: number;
  readonly rows: readonly HistoryRow[];
  readonly shift: number;
  readonly sequence: number;
}

interface WantedRows {
  readonly history: RepositoryHistory | undefined;
  readonly scope: HistoryScopeQuery | undefined;
  readonly key: string | undefined;
  readonly revision: number;
  readonly place: { readonly key: string; readonly top: string | undefined };
}

export function useGraphRows({
  history,
  scope,
  revision,
  scrollRef,
  activeOid,
  place,
}: {
  readonly history: RepositoryHistory | undefined;
  readonly scope: HistoryScopeQuery | undefined;
  readonly revision: number;
  readonly scrollRef: RefObject<HTMLElement | null>;
  readonly activeOid: RefObject<string | undefined>;
  readonly place: { readonly key: string; readonly top: string | undefined };
}) {
  const key = scope === undefined ? undefined : JSON.stringify(scope);
  const [answer, setAnswer] = useState<GraphRowsAnswer>();
  const [failure, setFailure] = useState<HistoryFailure>();
  const wanted = useRef<WantedRows | undefined>(undefined);
  const range = useRef({ first: 0, last: 40 });
  const shown = useRef(answer);
  const shifted = useRef(0);
  const failed = useRef(false);
  const inFlight = useRef(false);
  const reread = useRef(false);
  const placed = useRef<string | undefined>(undefined);
  const sequence = useRef(0);

  const request = useCallback(() => {
    const target = wanted.current;
    const current = shown.current;
    const { first, last } = range.current;
    if (
      target === undefined ||
      (current !== undefined && shifted.current !== current.sequence) ||
      inFlight.current ||
      failed.current ||
      target.history === undefined ||
      target.scope === undefined ||
      target.key === undefined ||
      (current?.history === target.history &&
        current.key === target.key &&
        current.revision === target.revision &&
        placed.current === target.place.key &&
        first >= (current.start === 0 ? 0 : current.start + prefetch) &&
        last <
          (current.end >= current.total ? current.end : current.end - prefetch))
    )
      return;
    inFlight.current = true;
    const {
      history: targetHistory,
      key: targetKey,
      scope: targetScope,
      revision: targetRevision,
    } = target;
    const moved =
      current?.history === targetHistory &&
      (current.key !== targetKey || current.revision !== targetRevision);
    const { key: placeKey, top } = target.place;
    const returning = placed.current !== placeKey && top !== undefined;
    const pinned = returning
      ? {
          oid: top,
          index: Math.floor(
            (scrollRef.current?.scrollTop ?? 0) / graphRowHeight,
          ),
        }
      : moved
        ? anchor(current, targetScope, scrollRef.current, activeOid.current)
        : undefined;
    const start = Math.max(0, first - margin);
    const end = last + margin + 1;
    const missing = missingRows(
      current?.history === targetHistory &&
        !moved &&
        !returning &&
        !reread.current
        ? current
        : undefined,
      start,
      end,
    );
    void targetHistory
      .ask({
        _tag: "Rows",
        scope: targetScope,
        start: missing.start,
        end: missing.end,
        ...(pinned === undefined ? {} : { anchor: pinned }),
      })
      .then(
        (answer) => {
          const rows = missing.merge(answer);
          inFlight.current = false;
          reread.current = rows === undefined;
          if (rows === undefined) {
            request();
            return;
          }
          placed.current = placeKey;
          sequence.current += 1;
          const next = {
            history: targetHistory,
            key: targetKey,
            scope: targetScope,
            revision: targetRevision,
            served: rows.revision,
            total: rows.total,
            start: rows.start,
            end: end + rows.shift,
            rows: rows.rows,
            shift: rows.shift,
            sequence: sequence.current,
          };
          shown.current = next;
          setAnswer(next);
        },
        (error: HistoryFailure) => {
          inFlight.current = false;
          failed.current = true;
          setFailure(error);
        },
      );
  }, [scrollRef, activeOid]);

  useEffect(() => {
    wanted.current = {
      history,
      scope,
      key,
      revision,
      place: { key: place.key, top: place.top },
    };
    request();
  }, [history, scope, key, revision, place.key, place.top, request]);

  const onRange = useCallback(
    (first: number, last: number) => {
      range.current = { first, last };
      request();
    },
    [request],
  );

  const retry = () => {
    failed.current = false;
    setFailure(undefined);
    request();
  };

  useLayoutEffect(() => {
    if (answer === undefined || shifted.current === answer.sequence) return;
    shifted.current = answer.sequence;
    const element = scrollRef.current;
    if (answer.shift !== 0 && element !== null) {
      element.scrollTop += answer.shift * graphRowHeight;
      const { first, last } = range.current;
      const top = Math.floor(element.scrollTop / graphRowHeight);
      range.current = { first: top, last: top + last - first };
    }
    request();
  }, [answer, scrollRef, request]);

  const shownAnswer = answer?.history === history ? answer : undefined;
  const current = shownAnswer?.key === key ? shownAnswer : undefined;
  return {
    answer: shownAnswer,
    loading: current === undefined && failure === undefined,
    failure,
    retry,
    onRange,
  };
}

function missingRows(
  shown: GraphRowsAnswer | undefined,
  start: number,
  end: number,
) {
  const whole = {
    start,
    end,
    merge: (rows: HistoryRows): HistoryRows | undefined => rows,
  };
  if (shown === undefined) return whole;
  const shownEnd = shown.start + shown.rows.length;
  if (start >= shown.start && start < shownEnd && end > shownEnd)
    return {
      start: shownEnd,
      end,
      merge: (rows: HistoryRows) =>
        rows.revision === shown.served
          ? {
              ...rows,
              start,
              rows: [...shown.rows.slice(start - shown.start), ...rows.rows],
            }
          : undefined,
    };
  if (end > shown.start && end <= shownEnd && start < shown.start)
    return {
      start,
      end: shown.start,
      merge: (rows: HistoryRows) =>
        rows.revision === shown.served
          ? {
              ...rows,
              rows: [...rows.rows, ...shown.rows.slice(0, end - shown.start)],
            }
          : undefined,
    };
  return whole;
}

function anchor(
  shown: GraphRowsAnswer,
  scope: HistoryScopeQuery,
  element: HTMLElement | null,
  activeOid: string | undefined,
) {
  const scrollTop = element?.scrollTop ?? 0;
  const top = Math.floor(scrollTop / graphRowHeight);
  if (shown.scope.order !== scope.order && activeOid !== undefined)
    return { oid: activeOid, index: top };
  if (scrollTop <= 0) return undefined;
  const oid = shown.rows[top - shown.start]?.commit.oid;
  return oid === undefined ? undefined : { oid, index: top };
}

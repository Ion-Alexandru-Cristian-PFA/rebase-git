import { maximumCherryPickCommits } from "#contracts/repository-operations/repository-operations.contract.ts";
import { maximumPlanCommits } from "#web/features/rebase/rebase-plan.ts";
import type { HistoryScopeQuery } from "#web/features/repository-history/history-view.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

export type CommitGraphSelectionMode =
  | "replace"
  | "toggle"
  | "range"
  | "activate";

const maximumListedCommits = Math.max(
  maximumCherryPickCommits,
  maximumPlanCommits,
);

interface SpanEdge {
  readonly oid: string;
  readonly index: number;
}

interface SelectionSpan {
  readonly first: SpanEdge;
  readonly last: SpanEdge;
}

export interface CommitGraphSelection {
  readonly selectedOids: readonly string[];
  readonly span: SelectionSpan | undefined;
  readonly activeOid?: string;
  readonly hiddenOid?: string;
  readonly activeIndex: number;
  readonly anchorOid?: string;
  readonly anchorIndex?: number;
}

export const emptySelection: CommitGraphSelection = {
  selectedOids: [],
  span: undefined,
  activeIndex: 0,
};

export function inspectedOid({ activeOid, hiddenOid }: CommitGraphSelection) {
  return activeOid ?? hiddenOid;
}

export interface SelectedCommits {
  readonly count: number;
  readonly oids: readonly string[] | undefined;
  readonly rows?: { readonly start: number; readonly end: number };
  readonly has: (oid: string, index: number | undefined) => boolean;
}

export function selectCommit(
  state: CommitGraphSelection,
  oid: string,
  index: number,
  mode: Exclude<CommitGraphSelectionMode, "range">,
): CommitGraphSelection {
  if (mode === "activate")
    return { ...state, activeOid: oid, activeIndex: index };
  if (mode === "replace")
    return {
      selectedOids: [oid],
      span: undefined,
      activeOid: oid,
      activeIndex: index,
      anchorOid: oid,
      anchorIndex: index,
    };
  const selected = state.selectedOids.includes(oid)
    ? state.selectedOids.filter((candidate) => candidate !== oid)
    : [...state.selectedOids, oid];
  return {
    selectedOids: selected,
    span: undefined,
    activeOid: oid,
    activeIndex: index,
    anchorOid: oid,
    anchorIndex: index,
  };
}

export function spanBetween(from: SpanEdge, to: SpanEdge) {
  const [first, last] = from.index <= to.index ? [from, to] : [to, from];
  return last.index - first.index + 1 > maximumListedCommits
    ? { first, last }
    : undefined;
}

export function selectedCommits({
  selectedOids,
  span,
}: CommitGraphSelection): SelectedCommits {
  if (span === undefined) {
    const oids = new Set(selectedOids);
    return {
      count: selectedOids.length,
      oids: selectedOids,
      has: (oid) => oids.has(oid),
    };
  }
  return {
    count: span.last.index - span.first.index + 1,
    oids: undefined,
    rows: { start: span.first.index, end: span.last.index + 1 },
    has: (_oid, index) =>
      index !== undefined &&
      index >= span.first.index &&
      index <= span.last.index,
  };
}

export async function selectAll(
  total: number,
  oidsBetween: (
    from: number,
    to: number,
  ) => Promise<readonly string[] | undefined>,
) {
  if (total <= maximumListedCommits) {
    const oids = await oidsBetween(0, total - 1);
    return oids?.length === total
      ? { selectedOids: oids, span: undefined }
      : undefined;
  }
  const [first, last] = await Promise.all([
    oidsBetween(0, 0),
    oidsBetween(total - 1, total - 1),
  ]);
  const firstOid = first?.[0];
  const lastOid = last?.[0];
  return firstOid === undefined || lastOid === undefined
    ? undefined
    : {
        selectedOids: [],
        span: spanBetween(
          { oid: firstOid, index: 0 },
          { oid: lastOid, index: total - 1 },
        ),
      };
}

export interface GraphOpening {
  readonly key: string;
  readonly selected: string | undefined;
  readonly head: string | undefined;
  readonly branch: string | undefined;
  readonly headKnown: boolean;
  readonly loading: boolean;
}

export async function landingCommit(
  history: RepositoryHistory | undefined,
  scope: HistoryScopeQuery | undefined,
  { selected, head }: Pick<GraphOpening, "selected" | "head">,
) {
  const oids = [selected, head].filter((oid) => oid !== undefined);
  if (history === undefined || scope === undefined || oids.length === 0)
    return undefined;
  const rows = await history.ask({ _tag: "Locate", scope, oids });
  return oids.flatMap((oid, at) => {
    const index = rows[at];
    return index === undefined ? [] : [{ oid, index }];
  })[0];
}

export async function reconcile(
  history: RepositoryHistory | undefined,
  scope: HistoryScopeQuery | undefined,
  state: CommitGraphSelection,
  total: number,
  oidsBetween: (
    from: number,
    to: number,
  ) => Promise<readonly string[] | undefined>,
): Promise<CommitGraphSelection | undefined> {
  if (history === undefined || scope === undefined) return undefined;
  const inspected = inspectedOid(state);
  if (total === 0)
    return inspected === undefined
      ? emptySelection
      : { ...emptySelection, hiddenOid: inspected };
  const tracked = [
    ...new Set([
      ...state.selectedOids,
      ...(inspected === undefined ? [] : [inspected]),
      ...(state.anchorOid === undefined ? [] : [state.anchorOid]),
      ...(state.span === undefined
        ? []
        : [state.span.first.oid, state.span.last.oid]),
    ]),
  ];
  const located =
    tracked.length === 0
      ? []
      : await history.ask({ _tag: "Locate", scope, oids: tracked });
  const positions = new Map(
    tracked.flatMap((oid, index) => {
      const row = located[index];
      return row === undefined ? [] : [[oid, row] as const];
    }),
  );
  const activeRow =
    inspected === undefined ? undefined : positions.get(inspected);
  const activeIndex =
    activeRow ?? Math.max(0, Math.min(state.activeIndex, total - 1));
  const hidden =
    inspected !== undefined &&
    activeRow === undefined &&
    (await history.ask({ _tag: "Find", scope, oid: inspected })) !== undefined;
  const activeOid = hidden
    ? undefined
    : activeRow === undefined
      ? (await oidsBetween(activeIndex, activeIndex))?.[0]
      : inspected;
  const anchorRow =
    state.anchorOid === undefined ? undefined : positions.get(state.anchorOid);
  const selected =
    state.span === undefined
      ? {
          selectedOids: state.selectedOids
            .filter((oid) => positions.has(oid))
            .sort(
              (left, right) =>
                (positions.get(left) ?? 0) - (positions.get(right) ?? 0),
            ),
          span: undefined,
        }
      : await locatedSpan(state.span, positions, oidsBetween);
  return {
    ...selected,
    activeIndex,
    ...(hidden ? { hiddenOid: inspected } : {}),
    ...(activeOid === undefined ? {} : { activeOid }),
    ...(anchorRow === undefined || state.anchorOid === undefined
      ? activeOid === undefined
        ? {}
        : { anchorOid: activeOid, anchorIndex: activeIndex }
      : { anchorOid: state.anchorOid, anchorIndex: anchorRow }),
  };
}

async function locatedSpan(
  { first, last }: SelectionSpan,
  positions: ReadonlyMap<string, number>,
  oidsBetween: (
    from: number,
    to: number,
  ) => Promise<readonly string[] | undefined>,
) {
  const firstIndex = positions.get(first.oid);
  const lastIndex = positions.get(last.oid);
  if (firstIndex === undefined || lastIndex === undefined)
    return { selectedOids: [], span: undefined };
  const span = spanBetween(
    { oid: first.oid, index: firstIndex },
    { oid: last.oid, index: lastIndex },
  );
  if (span !== undefined) return { selectedOids: [], span };
  return {
    selectedOids:
      (await oidsBetween(
        Math.min(firstIndex, lastIndex),
        Math.max(firstIndex, lastIndex),
      )) ?? [],
    span: undefined,
  };
}

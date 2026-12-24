import {
  type ComparisonSide,
  isComparisonSide,
} from "#contracts/repository-comparison/compare-revisions.contract.ts";
import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type { RepositoryHead } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

export interface CompareInput {
  readonly _tag: "Compare";
  readonly from: ComparisonSide;
  readonly to: ComparisonSide;
}

export function isCompareInput(input: unknown): input is CompareInput {
  return (
    typeof input === "object" &&
    input !== null &&
    "_tag" in input &&
    input._tag === "Compare" &&
    "from" in input &&
    isComparisonSide(input.from) &&
    "to" in input &&
    isComparisonSide(input.to)
  );
}

export function compareTab(input: unknown) {
  if (!isCompareInput(input)) return undefined;
  const names: readonly [string] = [
    `Compare: ${sideName(input.from)} → ${sideName(input.to)}`,
  ];
  return { key: `${sideKey(input.from)}...${sideKey(input.to)}`, names };
}

function sideKey(side: ComparisonSide) {
  return `${side._tag}/${sideName(side)}`;
}

export function sideName(side: ComparisonSide) {
  switch (side._tag) {
    case "RemoteBranch":
      return `${side.remote}/${side.name}`;
    case "Commit":
      return side.oid.slice(0, 8);
    default:
      return side.name;
  }
}

export function sideLabel(
  side: ComparisonSide,
): Pick<RepositoryHistoryRefTarget, "name" | "type"> {
  const type =
    side._tag === "LocalBranch"
      ? "branch"
      : side._tag === "RemoteBranch"
        ? "remote-branch"
        : side._tag === "Tag"
          ? "tag"
          : "commit";
  return { name: sideName(side), type };
}

export interface CompareActions {
  readonly actionFor: (
    target: ComparisonSide | string,
  ) => Action<"compare"> | undefined;
  readonly offerFor: (oid: string) => Action<"compare"> | undefined;
  readonly pairFor: (
    oids: readonly string[],
  ) => Action<"compareTwo"> | undefined;
}

export function useCompareActions(
  history: Pick<RepositoryHistory, "ask"> | undefined,
  open: (input: CompareInput) => void,
): CompareActions {
  const errorToast = useErrorToast();
  const head = useActiveHead();
  const compare = (from: ComparisonSide, to: ComparisonSide) =>
    open({ _tag: "Compare", from, to });
  const label = `Compare with ${head?.branch ?? "HEAD"}`;
  const actions: Pick<CompareActions, "actionFor"> = {
    actionFor: (target) => {
      const to: ComparisonSide =
        typeof target === "string" ? { _tag: "Commit", oid: target } : target;
      if (head === undefined || isCurrent(to, head)) return undefined;
      return {
        id: "compare",
        label,
        enabled: true,
        run: () => {
          const current: ComparisonSide =
            head.branch === undefined
              ? { _tag: "Commit", oid: head.commit }
              : { _tag: "LocalBranch", name: head.branch };
          if (to._tag !== "Commit" || history === undefined) {
            compare(current, to);
            return;
          }
          void history
            .ask({ _tag: "Relation", from: to.oid, to: head.commit })
            .then(
              (relation) =>
                relation?.ahead === 0
                  ? compare(to, current)
                  : compare(current, to),
              () => compare(current, to),
            );
        },
      };
    },
  };
  return {
    ...actions,
    offerFor: (oid) =>
      head === undefined
        ? undefined
        : (actions.actionFor(oid) ?? {
            id: "compare",
            label,
            enabled: false,
            reason: "Select another commit",
            run: () => undefined,
          }),
    pairFor: (oids) => {
      const [first, second] = oids;
      if (
        first === undefined ||
        second === undefined ||
        oids.length !== 2 ||
        history === undefined
      )
        return undefined;
      return {
        id: "compareTwo",
        label: "Compare these two",
        enabled: true,
        run: () =>
          void Promise.all([
            history.ask({ _tag: "Commits", oids }),
            history.ask({ _tag: "Relation", from: first, to: second }),
          ]).then(
            ([commits, relation]) => {
              const committed = (oid: string) =>
                commits.find((commit) => commit.oid === oid)?.committer
                  .timestampSeconds ?? 0;
              const inOrder =
                relation?.ahead === 0 ||
                (relation?.behind !== 0 &&
                  committed(first) <= committed(second));
              const [older, newer] = inOrder
                ? [first, second]
                : [second, first];
              compare(
                { _tag: "Commit", oid: older },
                { _tag: "Commit", oid: newer },
              );
            },
            () => errorToast.show("compare"),
          ),
      };
    },
  };
}

function isCurrent(side: ComparisonSide, head: RepositoryHead) {
  return side._tag === "Commit"
    ? side.oid === head.commit
    : side._tag === "LocalBranch" && side.name === head.branch;
}

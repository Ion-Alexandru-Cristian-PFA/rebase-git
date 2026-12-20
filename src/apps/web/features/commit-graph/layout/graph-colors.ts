import { useLayoutEffect } from "react";
import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import {
  type CommitLaneRow,
  graphBranchColorIndex,
  graphRefName,
  laneColorCount,
} from "#web/features/repository-history/commit-lanes.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import type { Theme } from "#web/features/theme/theme.ts";

export const graphRemoteOpacity = 0.4;

export function graphLaneColor(color: number) {
  return `var(--lane-${color % laneColorCount})`;
}

export function graphNodeColorIndex(row: CommitLaneRow) {
  return row.lanesBefore.find((lane) => lane.id === row.nodeLaneId)?.color ?? 0;
}

export function graphNodeColor(row: CommitLaneRow) {
  return graphLaneColor(graphNodeColorIndex(row));
}

const canvasLaneColors = new Map<Theme, readonly string[]>();

export function graphCanvasLaneColors(theme: Theme) {
  const cached = canvasLaneColors.get(theme);
  if (cached !== undefined) return cached;
  const style = getComputedStyle(document.documentElement);
  const colors = Array.from({ length: laneColorCount }, (_, color) =>
    style.getPropertyValue(`--lane-${color}`).trim(),
  );
  canvasLaneColors.set(theme, colors);
  return colors;
}

export function graphColors(
  rows: readonly CommitLaneRow[],
  refs: readonly RepositoryHistoryRefTarget[],
  previousRefs?: ReadonlyMap<string, string>,
) {
  const nodes = new Map(rows.map((row) => [row.oid, graphNodeColor(row)]));
  return {
    nodes,
    refs: new Map(
      refs
        .filter((ref) => ref.type === "branch" || ref.type === "remote-branch")
        .map((ref) => {
          return [
            ref.name,
            nodes.get(ref.oid) ??
              previousRefs?.get(ref.name) ??
              graphLaneColor(graphBranchColorIndex(graphRefName(ref))),
          ];
        }),
    ),
  };
}

const shownRefColors = new WeakMap<
  RepositoryHistory,
  ReadonlyMap<string, string>
>();

export function useGraphColors(
  reader: RepositoryHistory | undefined,
  rows: readonly CommitLaneRow[],
  refs: readonly RepositoryHistoryRefTarget[],
) {
  const colors = graphColors(
    rows,
    refs,
    reader === undefined ? undefined : shownRefColors.get(reader),
  );
  useLayoutEffect(() => {
    if (reader !== undefined) shownRefColors.set(reader, colors.refs);
  }, [reader, colors.refs]);
  return colors;
}

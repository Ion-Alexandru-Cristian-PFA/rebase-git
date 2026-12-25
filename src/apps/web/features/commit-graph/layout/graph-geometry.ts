import type { CommitLaneRow } from "#web/features/repository-history/commit-lanes.ts";

export const graphRowHeight = 26;
export const graphHeaderHeight = 0;
const graphLanePitch = 16;
const graphLaneInset = 16;
export const graphMetadataColumns = "var(--graph-metadata-columns)";
export const graphMetadataWidth = "var(--graph-metadata-width)";
export const graphMetadataClassName =
  "[--graph-metadata-columns:136px_76px_92px] [--graph-metadata-width:304px] [--graph-subject-minimum:221px] @max-[760px]/graph:[--graph-metadata-columns:128px_92px] @max-[760px]/graph:[--graph-metadata-width:220px] @max-[640px]/graph:[--graph-metadata-columns:92px] @max-[640px]/graph:[--graph-metadata-width:92px] @max-[640px]/graph:[--graph-subject-minimum:120px] @max-[520px]/graph:[--graph-metadata-columns:28px] @max-[520px]/graph:[--graph-metadata-width:28px]";
export const graphAuthorCellClassName =
  "sticky right-[168px] @max-[760px]/graph:right-[92px] @max-[640px]/graph:hidden";
export const graphShaCellClassName =
  "sticky right-[92px] @max-[760px]/graph:hidden";
export const graphCopiedInsteadClassName =
  "hidden @max-[760px]/graph:inline @max-[520px]/graph:absolute @max-[520px]/graph:right-0 @max-[520px]/graph:bg-[var(--graph-row-background)] @max-[520px]/graph:px-3";
export const graphUncopiedDateClassName = "@max-[760px]/graph:hidden";

export function graphMinimumWidth(gutterWidth: number) {
  return `calc(${gutterWidth}px + var(--graph-subject-minimum) + ${graphMetadataWidth})`;
}

export function graphLaneX(slot: number) {
  return graphLaneInset + slot * graphLanePitch;
}

export function commitGraphGutterWidth(rows: readonly CommitLaneRow[]) {
  let maximum = 0;
  for (const row of rows) {
    for (const lane of row.lanesBefore) maximum = Math.max(maximum, lane.slot);
    for (const lane of row.lanesAfter) maximum = Math.max(maximum, lane.slot);
  }
  return graphLaneX(maximum) + 12;
}

export function commitGraphNodePosition(row: CommitLaneRow) {
  return graphLaneX(
    row.lanesBefore.find((lane) => lane.id === row.nodeLaneId)?.slot ?? 0,
  );
}

import {
  graphNodeColorIndex,
  graphRemoteOpacity,
} from "#web/features/commit-graph/layout/graph-colors.ts";
import {
  commitGraphNodePosition,
  graphLaneX,
  graphRowHeight,
} from "#web/features/commit-graph/layout/graph-geometry.ts";
import type { CommitLaneRow } from "#web/features/repository-history/commit-lanes.ts";

interface LaneStroke {
  readonly path: Path2D;
  readonly color: number;
  readonly opacity: number;
}

function graphTilePaths(
  rows: readonly CommitLaneRow[],
  left: number,
  width: number,
) {
  const strokes = new Map<string, LaneStroke>();
  const centers = new Path2D();
  const dots = new Map<number, Path2D>();
  for (const [index, row] of rows.entries()) {
    const top = index * graphRowHeight;
    const center = top + graphRowHeight / 2;
    const bottom = top + graphRowHeight;
    const nodeX = commitGraphNodePosition(row) - left;
    const lanesAfter = new Map(row.lanesAfter.map((lane) => [lane.id, lane]));
    const joined = [
      ...row.lanesBefore.filter(
        ({ id, far }) => far?.direction !== "down" && !lanesAfter.has(id),
      ),
      ...row.parentLaneIds.flatMap((id) => lanesAfter.get(id) ?? []),
    ].map(({ slot }) => graphLaneX(slot) - left);
    const joinStart = Math.min(nodeX, ...joined);
    const joinEnd = Math.max(nodeX, ...joined);
    const isCrossed = (x: number) =>
      x !== nodeX && x > joinStart && x < joinEnd;
    for (const lane of row.lanesBefore) {
      if (lane.id === row.nodeLaneId && !row.nodeHasIncomingLane) continue;
      const x = graphLaneX(lane.slot) - left;
      if (lane.far?.direction === "down") {
        if (x < -4 || x > width + 4) continue;
        drawFarArrow(
          laneStroke(strokes, lane.color, lane.remote),
          x,
          top,
          center + 2,
        );
        continue;
      }
      const joinsNode = lane.id !== row.nodeLaneId && !lanesAfter.has(lane.id);
      const targetX = joinsNode ? nodeX : x;
      if (Math.max(x, targetX) < -4 || Math.min(x, targetX) > width + 4)
        continue;
      const stroke = laneStroke(
        strokes,
        lane.incomingColor ?? lane.color,
        lane.remote,
      );
      if (joinsNode) drawJoin(stroke, x, top, nodeX, center);
      else {
        stroke.moveTo(x, top);
        if (isCrossed(x)) {
          stroke.lineTo(x, center - 2);
          stroke.moveTo(x, center + 2);
        }
        stroke.lineTo(x, lane.id === row.nodeLaneId ? center : bottom);
      }
    }
    for (const id of row.parentLaneIds) {
      const parent = lanesAfter.get(id);
      if (parent === undefined) continue;
      const parentX = graphLaneX(parent.slot) - left;
      if (Math.max(parentX, nodeX) < -4 || Math.min(parentX, nodeX) > width + 4)
        continue;
      drawJoin(
        laneStroke(
          strokes,
          parent.incomingColor ?? parent.color,
          row.nodeRemote,
        ),
        parentX,
        bottom,
        nodeX,
        center,
      );
    }
    for (const lane of row.lanesAfter) {
      const x = graphLaneX(lane.slot) - left;
      if (
        lane.far?.direction !== "up" ||
        x < -4 ||
        x > width + 4 ||
        row.lanesBefore.some((before) => before.id === lane.id)
      )
        continue;
      drawFarArrow(
        laneStroke(strokes, lane.color, lane.remote),
        x,
        bottom,
        center - 2,
      );
    }
    if (nodeX < -4 || nodeX > width + 4) continue;
    if (!row.nodeRemote) {
      const color = graphNodeColorIndex(row);
      const dot = dots.get(color) ?? new Path2D();
      dots.set(color, dot);
      dot.moveTo(nodeX + 4, center);
      dot.arc(nodeX, center, 4, 0, Math.PI * 2);
      continue;
    }
    const path = laneStroke(strokes, graphNodeColorIndex(row), true);
    path.moveTo(nodeX + 3, center);
    path.arc(nodeX, center, 3, 0, Math.PI * 2);
    centers.moveTo(nodeX + 2, center);
    centers.arc(nodeX, center, 2, 0, Math.PI * 2);
  }
  return { strokes, centers, dots };
}

function laneStroke(
  strokes: Map<string, LaneStroke>,
  color: number,
  remote: boolean,
) {
  const key = `${color}:${remote}`;
  let stroke = strokes.get(key);
  if (stroke === undefined) {
    stroke = {
      path: new Path2D(),
      color,
      opacity: remote ? graphRemoteOpacity : 1,
    };
    strokes.set(key, stroke);
  }
  return stroke.path;
}

function drawJoin(
  path: Path2D,
  laneX: number,
  laneY: number,
  nodeX: number,
  nodeY: number,
) {
  path.moveTo(laneX, laneY);
  if (laneX !== nodeX) path.arcTo(laneX, nodeY, nodeX, nodeY, 7);
  path.lineTo(nodeX, nodeY);
}

function drawFarArrow(path: Path2D, x: number, fromY: number, tipY: number) {
  const wing = tipY > fromY ? -3.5 : 3.5;
  path.moveTo(x, fromY);
  path.lineTo(x, tipY);
  path.moveTo(x - 3.5, tipY + wing);
  path.lineTo(x, tipY);
  path.lineTo(x + 3.5, tipY + wing);
}

export function drawGraphTile(
  canvas: HTMLCanvasElement,
  rows: readonly CommitLaneRow[],
  left: number,
  width: number,
  ratio: number,
  laneColors: readonly string[],
) {
  const height = rows.length * graphRowHeight;
  if (width <= 0 || height <= 0) {
    canvas.width = 0;
    canvas.height = 0;
    return;
  }
  const pixelWidth = Math.ceil(width * ratio);
  const pixelHeight = Math.ceil(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext("2d");
  if (context === null) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.lineCap = "butt";
  context.lineWidth = 2;
  context.clearRect(0, 0, width, height);
  const { strokes, centers, dots } = graphTilePaths(rows, left, width);
  for (const { path, color, opacity } of strokes.values()) {
    context.strokeStyle = laneColors[color % laneColors.length] ?? "";
    context.globalAlpha = opacity;
    context.stroke(path);
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = "destination-out";
  context.fill(centers);
  context.globalCompositeOperation = "source-over";
  for (const [color, dot] of dots) {
    context.fillStyle = laneColors[color % laneColors.length] ?? "";
    context.fill(dot);
  }
}

import { memo, type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { GraphVirtualRow } from "#web/features/commit-graph/components/commit-graph-virtual-window.tsx";
import { graphCanvasLaneColors } from "#web/features/commit-graph/layout/graph-colors.ts";
import {
  commitGraphGutterWidth,
  graphRowHeight,
} from "#web/features/commit-graph/layout/graph-geometry.ts";
import { drawGraphTile } from "#web/features/commit-graph/layout/graph-tile.ts";
import type { CommitLaneRow } from "#web/features/repository-history/commit-lanes.ts";
import { useTheme } from "#web/features/theme/theme.ts";

const tileRows = 32;

export function CommitGraphCanvas({
  laneRows,
  offset,
  virtualRows,
  scrollRef,
  viewportWidth,
}: {
  readonly laneRows: readonly CommitLaneRow[];
  readonly offset: number;
  readonly virtualRows: readonly GraphVirtualRow[];
  readonly scrollRef: RefObject<HTMLTableElement | null>;
  readonly viewportWidth: number;
}) {
  const theme = useTheme();
  const laneColors = graphCanvasLaneColors(theme);
  const [left, setLeft] = useState(0);
  const [pixelRatio, setPixelRatio] = useState(
    () => window.devicePixelRatio || 1,
  );
  useLayoutEffect(() => {
    const query = window.matchMedia(`(resolution: ${pixelRatio}dppx)`);
    const refresh = () => setPixelRatio(window.devicePixelRatio || 1);
    query.addEventListener("change", refresh);
    return () => query.removeEventListener("change", refresh);
  }, [pixelRatio]);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const scroll = () =>
      setLeft(Math.max(0, Math.floor(element.scrollLeft / 256) * 256 - 256));
    scroll();
    element.addEventListener("scroll", scroll, { passive: true });
    return () => element.removeEventListener("scroll", scroll);
  }, [scrollRef]);
  const tiles = new Set(
    virtualRows
      .filter((row) => laneRows[row.index] !== undefined)
      .map((row) => Math.floor((row.index + offset) / tileRows)),
  );
  const graphWidth = commitGraphGutterWidth(laneRows);
  const maximumWidth = Math.min(graphWidth, viewportWidth + 768);
  const ratio = Math.min(
    pixelRatio,
    2,
    Math.sqrt(
      (63 * 1_048_576) /
        Math.max(1, tiles.size * maximumWidth * tileRows * graphRowHeight * 4),
    ),
  );
  return [...tiles].map((tile) => (
    <GraphTile
      key={tile}
      tile={tile}
      offset={offset}
      laneRows={laneRows}
      left={left}
      maximumWidth={maximumWidth}
      ratio={ratio}
      laneColors={laneColors}
    />
  ));
}

const GraphTile = memo(function GraphTile({
  tile,
  offset,
  laneRows,
  left,
  maximumWidth,
  ratio,
  laneColors,
}: {
  readonly tile: number;
  readonly offset: number;
  readonly laneRows: readonly CommitLaneRow[];
  readonly left: number;
  readonly maximumWidth: number;
  readonly ratio: number;
  readonly laneColors: readonly string[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const start = Math.max(0, tile * tileRows - offset);
  const end = Math.min(laneRows.length, (tile + 1) * tileRows - offset);
  const rows = laneRows.slice(start, end);
  const gutterWidth = commitGraphGutterWidth(rows);
  const width = Math.max(0, Math.min(gutterWidth - left, maximumWidth));
  const height = rows.length * graphRowHeight;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    drawGraphTile(canvas, rows, left, width, ratio, laneColors);
  }, [rows, width, ratio, left, laneColors]);

  return (
    <tr
      inert
      className="pointer-events-none absolute z-[1] block overflow-hidden"
      style={{ top: (offset + start) * graphRowHeight, left, width, height }}
    >
      <td className="block p-0">
        <canvas ref={canvasRef} />
      </td>
    </tr>
  );
});

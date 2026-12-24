import type { BranchesSidebarRow } from "#web/features/branches-sidebar/branches-sidebar-state.ts";

export type RefSelectionMode = "replace" | "toggle" | "range" | "keep";

export function selectRefRows(
  rows: readonly BranchesSidebarRow[],
  selected: ReadonlySet<string>,
  anchorId: string | undefined,
  rowId: string,
  mode: RefSelectionMode,
): ReadonlySet<string> {
  const kinds = new Map(
    rows.flatMap((row) => {
      const kind = selectableKind(row);
      return kind === undefined ? [] : [[row.id, kind] as const];
    }),
  );
  const kind = kinds.get(rowId);
  const sameKind = (id: string | undefined): id is string =>
    id !== undefined && kinds.get(id) === kind;
  if (kind === undefined || mode === "replace") return new Set();
  if (mode === "keep") return selected.has(rowId) ? selected : new Set();
  if (mode === "toggle") {
    const kept = [...selected].filter(sameKind);
    const next = new Set(
      kept.length === 0 && sameKind(anchorId) ? [anchorId] : kept,
    );
    if (next.has(rowId)) next.delete(rowId);
    else next.add(rowId);
    return next;
  }
  const from = rows.findIndex((row) => row.id === anchorId);
  const to = rows.findIndex((row) => row.id === rowId);
  if (from < 0 || !sameKind(anchorId)) return new Set([rowId]);
  return new Set(
    rows
      .slice(Math.min(from, to), Math.max(from, to) + 1)
      .filter((row) => selectableKind(row) === kind)
      .map((row) => row.id),
  );
}

function selectableKind(row: BranchesSidebarRow | undefined) {
  return row?.kind === "ref" ? row.target._tag : undefined;
}

export function nextRowOfKind(
  rows: readonly BranchesSidebarRow[],
  rowId: string | undefined,
  step: 1 | -1,
): string | undefined {
  const from = rows.findIndex((row) => row.id === rowId);
  const kind = selectableKind(rows[from]);
  if (kind === undefined) return undefined;
  for (let index = from + step; rows[index] !== undefined; index += step)
    if (selectableKind(rows[index]) === kind) return rows[index]?.id;
  return undefined;
}

export function sectionRefRowIds(
  rows: readonly BranchesSidebarRow[],
  sectionId: string,
): readonly string[] {
  return rows
    .filter((row) => row.kind === "ref" && row.sectionId === sectionId)
    .map((row) => row.id);
}

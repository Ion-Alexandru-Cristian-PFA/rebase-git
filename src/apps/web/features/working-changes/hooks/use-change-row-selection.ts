import { useRef, useState } from "react";
import type {
  ChangedFile,
  ChangeSection,
  RepositoryChanges,
  ViewedChange,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { diffReveals } from "#web/features/file-diff/diff-reveal.ts";
import {
  type ChangeTreeRow,
  nearestFile,
} from "#web/features/file-diff/file-tree.ts";
import { viewedChange } from "#web/features/working-changes/hooks/use-change-selection.ts";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import type { ShowChangeInput } from "#web/features/working-changes/show-change.ts";

export type ChangeRow = ChangeTreeRow<ChangedFile>;

interface Modifiers {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
}

export type CheckedPaths = Readonly<Record<ChangeSection, ReadonlySet<string>>>;

const nothingChecked: CheckedPaths = {
  unstaged: new Set(),
  staged: new Set(),
};

export function useCheckedFiles(
  changes: RepositoryChanges | undefined,
  requested: ShowChangeInput | undefined,
) {
  const [checked, setChecked] = useState(nothingChecked);
  const [shownRequest, setShownRequest] = useState(requested);
  if (requested !== shownRequest) {
    setShownRequest(requested);
    setChecked(nothingChecked);
  }
  for (const section of ["unstaged", "staged"] as const) {
    const paths = checked[section];
    if (changes === undefined || paths.size === 0) continue;
    const kept = changes[section].filter(({ path }) => paths.has(path));
    if (kept.length < paths.size)
      setChecked((current) => ({
        ...current,
        [section]: new Set(kept.map(({ path }) => path)),
      }));
  }
  const anchors = useRef<Partial<Record<ChangeSection, string>>>({});
  const checkOnly = ({ section, path }: ViewedChange) => {
    anchors.current = { [section]: path };
    setChecked({ ...nothingChecked, [section]: new Set([path]) });
  };
  return { checked, setChecked, anchors, checkOnly };
}

export type CheckedFiles = ReturnType<typeof useCheckedFiles>;

export function useChangeRowSelection(
  { selection, select }: Pick<WorkingChangesView, "selection" | "select">,
  section: ChangeSection,
  { checked: checkedPaths, setChecked, anchors, checkOnly }: CheckedFiles,
) {
  const checked = checkedPaths[section];
  const viewed = viewedChange(selection);
  const folder =
    selection !== null && "folder" in selection && selection.section === section
      ? selection.folder
      : undefined;
  const current = (row: ChangeRow) =>
    row.file === undefined
      ? row.key === folder
      : viewed?.section === section && viewed.path === row.key;
  const selectFolder = (row: ChangeRow) => {
    anchors.current = { [section]: row.key };
    setChecked(nothingChecked);
    select({ section, folder: row.key });
  };
  const open = (row: ChangeRow) => {
    if (row.file === undefined) return selectFolder(row);
    diffReveals.emit(`${section}:${row.key}`);
    checkOnly({ section, path: row.key });
    select({ section, path: row.key });
  };
  const extend = (
    row: ChangeRow,
    modifiers: Modifiers,
    rows: readonly ChangeRow[],
    index: number,
    focus?: (key: string) => void,
  ) => {
    const shown = rows.findIndex(
      (entry) => entry.file !== undefined && current(entry),
    );
    const anchor = rows.findIndex(
      (entry) => entry.key === anchors.current[section],
    );
    const start = anchor < 0 ? shown : anchor;
    const anyShown = rows.some(({ paths }) =>
      paths.some((path) => checked.has(path)),
    );
    const chosen = anyShown ? checked : new Set(rows.find(current)?.paths);
    const paths =
      modifiers.shiftKey && start >= 0
        ? rows
            .slice(Math.min(start, index), Math.max(start, index) + 1)
            .flatMap((entry) =>
              entry.file || entry === row ? entry.paths : [],
            )
        : row.paths;
    const next = new Set(modifiers.shiftKey ? [] : chosen);
    const remove = !modifiers.shiftKey && paths.every((path) => next.has(path));
    for (const path of paths) {
      if (remove) next.delete(path);
      else next.add(path);
    }
    const nearest = remove
      ? (nearestFile(rows, index, (path) => next.has(path)) ??
        rows.flatMap((entry) => entry.paths).find((path) => next.has(path)))
      : undefined;
    if (nearest !== undefined && next.size === 1) {
      anchors.current[section] = nearest;
      setChecked((selected) => ({ ...selected, [section]: next }));
      select({ section, path: nearest });
      return;
    }
    setChecked((selected) => ({ ...selected, [section]: next }));
    if (nearest !== undefined) {
      if (index === shown || folder !== undefined)
        select({ section, path: nearest });
      if (rows.some((entry) => entry.key === nearest)) focus?.(nearest);
    } else if (!(viewed?.section === section && next.has(viewed.path))) {
      const added = row.paths.find((path) => next.has(path));
      if (added !== undefined) select({ section, path: added });
    }
    if (!modifiers.shiftKey) anchors.current[section] = nearest ?? row.key;
  };
  return {
    checked,
    folder,
    marks: (path: string) =>
      folder === undefined
        ? viewed?.section === section && viewed.path === path
        : path.startsWith(folder),
    current,
    open,
    checkAll: (paths: readonly string[], path: string) => {
      anchors.current = { [section]: path };
      setChecked({ ...nothingChecked, [section]: new Set(paths) });
      if (viewed?.section !== section || viewed.path !== path)
        select({ section, path });
    },
    click: (
      row: ChangeRow,
      modifiers: Modifiers,
      rows: readonly ChangeRow[],
      index: number,
      focus: (key: string) => void,
    ) => {
      if (modifiers.metaKey || modifiers.ctrlKey || modifiers.shiftKey)
        return extend(row, modifiers, rows, index, focus);
      open(row);
    },
    move: (
      row: ChangeRow,
      modifiers: Modifiers,
      rows: readonly ChangeRow[],
      index: number,
    ) => {
      if (!modifiers.shiftKey) return open(row);
      if (row.file !== undefined) extend(row, modifiers, rows, index);
    },
    menuOpened: (row: ChangeRow) => {
      if (row.file === undefined || !checked.has(row.key)) open(row);
    },
  };
}

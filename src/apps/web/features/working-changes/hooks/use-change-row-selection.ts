import { useRef, useState } from "react";
import type {
  ChangedFile,
  ChangeSection,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeTreeRow } from "#web/features/file-diff/file-tree.ts";
import { viewedChange } from "#web/features/working-changes/hooks/use-change-selection.ts";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";

export type ChangeRow = ChangeTreeRow<ChangedFile>;

interface Modifiers {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
}

type CheckedPaths = Readonly<Record<ChangeSection, ReadonlySet<string>>>;

const nothingChecked: CheckedPaths = {
  unstaged: new Set(),
  staged: new Set(),
};

export function useCheckedFiles(changes: RepositoryChanges | undefined) {
  const [checked, setChecked] = useState(nothingChecked);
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
  return { checked, setChecked, anchors };
}

export type CheckedFiles = ReturnType<typeof useCheckedFiles>;

export function useChangeRowSelection(
  { selection, select }: Pick<WorkingChangesView, "selection" | "select">,
  section: ChangeSection,
  { checked: checkedPaths, setChecked, anchors }: CheckedFiles,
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
    anchors.current = { [section]: row.key };
    setChecked({ ...nothingChecked, [section]: new Set(row.paths) });
    select({ section, path: row.key });
  };
  const extend = (
    row: ChangeRow,
    modifiers: Modifiers,
    rows: readonly ChangeRow[],
    index: number,
  ) => {
    const start = rows.findIndex(
      (entry) => entry.key === anchors.current[section],
    );
    const paths =
      modifiers.shiftKey && start >= 0
        ? rows
            .slice(Math.min(start, index), Math.max(start, index) + 1)
            .flatMap((entry) => (entry.file ? entry.paths : []))
        : row.paths;
    setChecked((selected) => {
      const next = new Set(modifiers.shiftKey ? [] : selected[section]);
      const remove =
        !modifiers.shiftKey && paths.every((path) => next.has(path));
      for (const path of paths) {
        if (remove) next.delete(path);
        else next.add(path);
      }
      return { ...selected, [section]: next };
    });
    if (!modifiers.shiftKey) anchors.current[section] = row.key;
  };
  return {
    checked,
    folder,
    current,
    open,
    checkAll: (paths: readonly string[]) =>
      setChecked({ ...nothingChecked, [section]: new Set(paths) }),
    pressed: (row: ChangeRow) =>
      row.file === undefined
        ? row.key === folder && checked.size === 0
        : checked.has(row.key),
    click: (
      row: ChangeRow,
      modifiers: Modifiers,
      rows: readonly ChangeRow[],
      index: number,
    ) => {
      if (
        row.file !== undefined &&
        (modifiers.metaKey || modifiers.ctrlKey || modifiers.shiftKey)
      )
        return extend(row, modifiers, rows, index);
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

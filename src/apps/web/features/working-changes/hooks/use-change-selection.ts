import { useMemo, useState } from "react";
import type {
  ChangedFile,
  ChangeSection,
  RepositoryChanges,
  ViewedChange,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { comparePaths, fileFilter } from "#web/features/file-diff/file-tree.ts";
import type { CheckedPaths } from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import type { ShowChangeInput } from "#web/features/working-changes/show-change.ts";

export interface ConflictSelection {
  readonly section: "conflicts";
  readonly path: string;
}

export interface FolderSelection {
  readonly section: ChangeSection;
  readonly folder: string;
}

export type SelectedChange = ViewedChange | ConflictSelection | FolderSelection;

export function viewedChange(
  selection: SelectedChange | null,
): ViewedChange | null {
  return selection === null ||
    selection.section === "conflicts" ||
    "folder" in selection
    ? null
    : selection;
}

export function inFolder(folder: string, path: string) {
  return path.startsWith(folder);
}

export function useChangeSelection(
  changes: RepositoryChanges | undefined,
  conflicted: readonly string[],
  filter: string,
  checked: CheckedPaths,
  requested: ShowChangeInput | undefined,
) {
  const visible = useMemo(
    () => filtered(changes, conflicted, filter),
    [changes, conflicted, filter],
  );
  const [selection, setSelection] = useState<SelectedChange | null>(null);
  const [shownRequest, setShownRequest] = useState<ShowChangeInput>();
  const [firstConflict] = conflicted;
  const stopped = firstConflict !== undefined;
  const [wasStopped, setWasStopped] = useState(stopped);
  if (stopped !== wasStopped) setWasStopped(stopped);
  if (
    requested !== undefined &&
    requested !== shownRequest &&
    changes !== undefined
  ) {
    setShownRequest(requested);
    const located = locate(changes, conflicted, requested.path);
    if (located !== null) {
      setSelection(located);
      return [located, setSelection] as const;
    }
  }
  if (stopped && !wasStopped && selection?.section !== "conflicts") {
    const first: ConflictSelection = {
      section: "conflicts",
      path: firstConflict,
    };
    setSelection(first);
    return [first, setSelection] as const;
  }
  const shown =
    selection === null
      ? changes === undefined
        ? null
        : firstChange(changes, conflicted)
      : settled(selection, changes, conflicted, visible);
  if (selection !== shown) setSelection(shown);
  return [matching(shown, visible, checked), setSelection] as const;
}

type VisibleChanges = ReturnType<typeof filtered>;

function filtered(
  changes: RepositoryChanges | undefined,
  conflicted: readonly string[],
  filter: string,
) {
  if (changes === undefined || filter === "") return { changes, conflicted };
  const matches = fileFilter(filter);
  return {
    changes: {
      ...changes,
      unstaged: changes.unstaged.filter((file) => matches(file.path)),
      staged: changes.staged.filter((file) => matches(file.path)),
    },
    conflicted: conflicted.filter(matches),
  };
}

function matching(
  selection: SelectedChange | null,
  { changes, conflicted }: VisibleChanges,
  checked: CheckedPaths,
) {
  if (selection === null || changes === undefined) return selection;
  const { section } = selection;
  const shown =
    section === "conflicts"
      ? conflicted.includes(selection.path)
      : holds(changes[section], selection);
  if (shown) return selection;
  return (
    (section === "conflicts"
      ? undefined
      : nearestChecked(selection, changes, checked)) ??
    firstChange(changes, conflicted)
  );
}

function nearestChecked(
  selection: ViewedChange | FolderSelection,
  changes: RepositoryChanges,
  checked: CheckedPaths,
): ViewedChange | undefined {
  const { section } = selection;
  const other = section === "staged" ? "unstaged" : "staged";
  for (const side of [section, other] as const) {
    const near = fileNear(
      changes[side].filter(({ path }) => checked[side].has(path)),
      selection,
    );
    if (near !== undefined) return { section: side, path: near.path };
  }
  return undefined;
}

function fileNear(
  files: readonly ChangedFile[],
  selection: ViewedChange | FolderSelection,
) {
  const left = {
    path: "folder" in selection ? selection.folder : selection.path,
  };
  return files.find((file) => comparePaths(file, left) > 0) ?? files.at(-1);
}

function holds(
  files: readonly ChangedFile[],
  selection: ViewedChange | FolderSelection,
) {
  return files.some((file) =>
    "folder" in selection
      ? inFolder(selection.folder, file.path)
      : file.path === selection.path,
  );
}

function nextChange(
  selection: ViewedChange | FolderSelection,
  { changes }: VisibleChanges,
): ViewedChange | undefined {
  const { section } = selection;
  const next = fileNear(changes?.[section] ?? [], selection);
  return next && { section, path: next.path };
}

function firstChange(
  changes: RepositoryChanges,
  conflicted: readonly string[],
): SelectedChange | null {
  const conflict = conflicted[0];
  if (conflict !== undefined) return { section: "conflicts", path: conflict };
  const file = changes.unstaged[0] ?? changes.staged[0];
  if (file === undefined) return null;
  return {
    path: file.path,
    section: changes.unstaged.length > 0 ? "unstaged" : "staged",
  };
}

function locate(
  changes: RepositoryChanges,
  conflicted: readonly string[],
  path: string,
): SelectedChange | null {
  if (conflicted.includes(path)) return { section: "conflicts", path };
  if (changes.unstaged.some((file) => file.path === path))
    return { section: "unstaged", path };
  if (changes.staged.some((file) => file.path === path))
    return { section: "staged", path };
  return null;
}

function settled(
  selection: SelectedChange,
  changes: RepositoryChanges | undefined,
  conflicted: readonly string[],
  visible: VisibleChanges,
): SelectedChange | null {
  if (changes === undefined) return selection;
  if (!("folder" in selection) && conflicted.includes(selection.path))
    return selection.section === "conflicts"
      ? selection
      : { section: "conflicts", path: selection.path };
  if (selection.section !== "conflicts") {
    if (holds(changes[selection.section], selection)) return selection;
    const next = nextChange(selection, visible);
    if (next !== undefined) return next;
  }
  return (
    ("folder" in selection
      ? null
      : locate(changes, conflicted, selection.path)) ??
    firstChange(changes, conflicted)
  );
}

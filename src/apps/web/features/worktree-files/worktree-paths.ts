import type { FileTreeBatchOperation } from "@pierre/trees";
import type { WorktreeFolder } from "#contracts/worktree-files/worktree-files.contract.ts";

export function withFolders(
  loaded: readonly string[],
  folders: readonly string[],
): readonly string[] {
  const known = new Set(loaded);
  const added = folders.filter((folder) => !known.has(folder));
  return added.length === 0 ? loaded : [...loaded, ...added];
}

function sameItems<Item>(left: readonly Item[], right: readonly Item[]) {
  return (
    left.length === right.length &&
    left.every((item, index) => item === right[index])
  );
}

interface WorktreePaths {
  readonly sources: readonly (WorktreeFolder | undefined)[];
  readonly matches: readonly string[];
  readonly paths: readonly string[];
  readonly ignored: readonly string[];
}

export function readTreePaths(
  previous: WorktreePaths | undefined,
  loaded: readonly string[],
  sources: readonly (WorktreeFolder | undefined)[],
  matches: readonly string[],
): WorktreePaths {
  if (
    previous !== undefined &&
    previous.matches === matches &&
    sameItems(previous.sources, sources)
  )
    return previous;
  const { paths, ignored } = treePaths(loaded, sources, matches);
  return {
    sources,
    matches,
    paths:
      previous !== undefined && sameItems(previous.paths, paths)
        ? previous.paths
        : paths,
    ignored:
      previous !== undefined && sameItems(previous.ignored, ignored)
        ? previous.ignored
        : ignored,
  };
}

function treePaths(
  loaded: readonly string[],
  sources: readonly (WorktreeFolder | undefined)[],
  matches: readonly string[],
) {
  const listed = new Map(
    loaded.flatMap((folder, index) => {
      const data = sources[index];
      return data === undefined ? [] : [[folder, data] as const];
    }),
  );
  const paths = new Set<string>();
  const ignored: string[] = [];
  const visit = (folder: string) => {
    for (const entry of listed.get(folder)?.entries ?? []) {
      const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
      const treePath = entry.kind === "folder" ? `${path}/` : path;
      paths.add(treePath);
      if (entry.ignored) ignored.push(treePath);
      if (entry.kind === "folder" && listed.has(path)) visit(path);
    }
  };
  visit("");
  for (const match of matches) {
    for (const folder of folderAncestors(match).slice(1))
      paths.add(`${folder}/`);
    paths.add(match);
  }
  return { paths: [...paths], ignored };
}

export function folderAncestors(path: string) {
  const parts = path.split("/");
  return parts.map((_, index) => parts.slice(0, index).join("/"));
}

export function pathUpdates(
  previous: readonly string[],
  next: readonly string[],
): FileTreeBatchOperation[] {
  const before = new Set(previous);
  const after = new Set(next);
  const removedFolders = new Set<string>();
  const updates: FileTreeBatchOperation[] = [];
  for (const path of byDepth(previous.filter((path) => !after.has(path)))) {
    if (insideRemoved(path, removedFolders)) continue;
    const folder = path.endsWith("/");
    updates.push({
      type: "remove",
      path,
      ...(folder ? { recursive: true } : {}),
    });
    if (folder) removedFolders.add(path);
  }
  for (const path of byDepth(next.filter((path) => !before.has(path))))
    updates.push({ type: "add", path });
  return updates;
}

function insideRemoved(path: string, removed: ReadonlySet<string>) {
  const end = path.endsWith("/") ? path.length - 1 : path.length;
  for (
    let slash = path.indexOf("/");
    slash >= 0 && slash < end;
    slash = path.indexOf("/", slash + 1)
  )
    if (removed.has(path.slice(0, slash + 1))) return true;
  return false;
}

function byDepth(paths: readonly string[]) {
  return paths
    .map((path) => ({ path, depth: path.split("/").filter(Boolean).length }))
    .sort((left, right) => left.depth - right.depth)
    .map(({ path }) => path);
}

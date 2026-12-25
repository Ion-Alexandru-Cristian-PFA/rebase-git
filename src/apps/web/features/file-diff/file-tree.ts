export interface ChangeTreeRow<File extends { readonly path: string }> {
  readonly key: string;
  readonly name: string;
  readonly depth: number;
  readonly paths: readonly string[];
  readonly file?: File;
}

export function fileFilter(filter: string) {
  const query = filter.toLowerCase();
  return (path: string) => query === "" || path.toLowerCase().includes(query);
}

export function shownPaths(
  files: readonly { readonly path: string }[],
  filter: string,
) {
  const matches = fileFilter(filter);
  return files
    .filter(({ path }) => matches(path))
    .sort(comparePaths)
    .map(({ path }) => path);
}

export interface ChangeTreeFile<File extends { readonly path: string }> {
  readonly folders: readonly ChangeTreeRow<File>[];
  readonly row: ChangeTreeRow<File>;
}

const pathOrder = new Intl.Collator(undefined, { numeric: true });

export function comparePaths(
  left: { readonly path: string },
  right: { readonly path: string },
) {
  const one = left.path;
  const other = right.path;
  if (one === other) return 0;
  let at = 0;
  while (one[at] === other[at]) at++;
  const start = at === 0 ? 0 : one.lastIndexOf("/", at - 1) + 1;
  const ours = segmentFrom(one, start);
  const theirs = segmentFrom(other, start);
  return (
    pathOrder.compare(ours, theirs) ||
    (ours === theirs ? one.length - other.length : ours < theirs ? -1 : 1)
  );
}

function segmentFrom(path: string, start: number) {
  const end = path.indexOf("/", start);
  return end === -1 ? path.slice(start) : path.slice(start, end);
}

export function changeTree<File extends { readonly path: string }>(
  files: readonly File[],
  tree: boolean,
  filter: string,
): readonly ChangeTreeFile<File>[] {
  const matches = fileFilter(filter);
  const visible = files.filter((file) => matches(file.path)).sort(comparePaths);
  if (!tree)
    return visible.map((file) => ({
      folders: [],
      row: {
        key: file.path,
        name: file.path,
        depth: 0,
        paths: [file.path],
        file,
      },
    }));
  const folderPaths = new Map<string, string[]>();
  for (const file of visible) {
    const parts = file.path.split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      const key = parts.slice(0, depth).join("/");
      const paths = folderPaths.get(key) ?? [];
      paths.push(file.path);
      folderPaths.set(key, paths);
    }
  }
  const children = new Map<string, Set<string>>();
  for (const file of visible) {
    const parts = file.path.split("/");
    parts.forEach((part, depth) => {
      const parent = parts.slice(0, depth).join("/");
      const entries = children.get(parent) ?? new Set<string>();
      entries.add(depth < parts.length - 1 ? `${part}/` : part);
      children.set(parent, entries);
    });
  }
  const joined = (key: string) => {
    const entries = children.get(key);
    return entries?.size === 1 && [...entries][0]?.endsWith("/") === true;
  };
  const folderRows = new Map<string, ChangeTreeRow<File>>();
  return visible.map((file) => {
    const parts = file.path.split("/");
    const folders: ChangeTreeRow<File>[] = [];
    let start = 0;
    for (let depth = 0; depth < parts.length - 1; depth++) {
      const key = parts.slice(0, depth + 1).join("/");
      if (joined(key)) continue;
      const folder = folderRows.get(key) ?? {
        key: `${key}/`,
        name: parts.slice(start, depth + 1).join("/"),
        depth: folders.length,
        paths: folderPaths.get(key) ?? [],
      };
      folderRows.set(key, folder);
      folders.push(folder);
      start = depth + 1;
    }
    return {
      folders,
      row: {
        key: file.path,
        name: parts.at(-1) ?? file.path,
        depth: folders.length,
        paths: [file.path],
        file,
      },
    };
  });
}

export function changeTreeRows<File extends { readonly path: string }>(
  tree: readonly ChangeTreeFile<File>[],
  collapsed: ReadonlySet<string>,
): readonly ChangeTreeRow<File>[] {
  const rows: ChangeTreeRow<File>[] = [];
  const shown = new Set<ChangeTreeRow<File>>();
  for (const { folders, row } of tree) {
    let hidden = false;
    for (const folder of folders) {
      if (!shown.has(folder)) {
        shown.add(folder);
        rows.push(folder);
      }
      if (collapsed.has(folder.key)) {
        hidden = true;
        break;
      }
    }
    if (!hidden) rows.push(row);
  }
  return rows;
}

export function nearestFile<File extends { readonly path: string }>(
  rows: readonly ChangeTreeRow<File>[],
  index: number,
  included: (path: string) => boolean,
) {
  for (let away = 1; away < rows.length; away++)
    for (const row of [rows[index + away], rows[index - away]])
      if (row?.file !== undefined && included(row.key)) return row.key;
  return undefined;
}

interface Located {
  readonly name: string;
  readonly path: string;
}

export function distinctLabels(
  items: readonly Located[],
): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  for (const [name, group] of Map.groupBy(items, (item) => item.name)) {
    const folders = new Map(
      group.map(({ path }) => [path, parentFolders(path)]),
    );
    for (const [path, parents] of folders) {
      const others = [...folders.values()].filter((other) => other !== parents);
      const depth = parents.findIndex((_, index) =>
        others.every(
          (other) => ending(other, index + 1) !== ending(parents, index + 1),
        ),
      );
      const parent = ending(parents, depth < 0 ? parents.length : depth + 1);
      labels.set(
        path,
        others.length === 0 || parent === "" ? name : `${name} (${parent})`,
      );
    }
  }
  return labels;
}

function ending(folders: readonly string[], count: number) {
  return folders.slice(-count).join("/");
}

function parentFolders(path: string) {
  return path
    .split(/[\\/]/)
    .filter((part) => part !== "")
    .slice(0, -1);
}

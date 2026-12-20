import { type FSWatcher, lstatSync, readdirSync, watch } from "node:fs";
import { join, relative, sep } from "node:path";
import type { RepositoryChangeKind } from "#contracts/environment-connection/environment-rpc.contract.ts";
import type {
  RepositoryWatchHandle,
  RepositoryWatchListener,
} from "#server/adapters/local-git/local-repository-watcher.ts";

export function watchGitDirectoryTree(
  root: string,
  classify: (path: readonly string[]) => RepositoryChangeKind | undefined,
  { changed, failed }: RepositoryWatchListener,
): RepositoryWatchHandle | undefined {
  const watchers = new Map<string, FSWatcher>();
  const kindOf = (path: string) => classify(relative(root, path).split(sep));
  const remove = (directory: string) => {
    for (const [path, watcher] of watchers) {
      if (path !== directory && !path.startsWith(`${directory}${sep}`))
        continue;
      watchers.delete(path);
      watcher.close();
    }
  };
  const refreshChild = (path: string, replaced: boolean) => {
    let directory = false;
    try {
      directory = lstatSync(path).isDirectory();
    } catch {}
    if (replaced && watchers.has(path)) remove(path);
    if (directory) attach(path);
    else if (watchers.has(path)) remove(path);
  };
  const refresh = (directory: string, replaced = false) => {
    try {
      const children = new Set(
        readdirSync(directory, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => join(directory, entry.name)),
      );
      for (const path of watchers.keys()) {
        if (path.startsWith(`${directory}${sep}`)) {
          const child = path.slice(directory.length + 1).split(sep)[0];
          if (
            replaced ||
            (child !== undefined && !children.has(join(directory, child)))
          )
            remove(path);
        }
      }
      for (const child of children) attach(child);
    } catch {
      remove(directory);
    }
  };
  const attach = (directory: string) => {
    if (watchers.has(directory) || kindOf(directory) === undefined) return;
    let watcher: FSWatcher;
    try {
      watcher = watch(directory, { persistent: false }, (event, name) => {
        if (watchers.get(directory) !== watcher) return;
        if (name === null) {
          refresh(directory, true);
          changed("Refs");
          return;
        }
        const path = join(directory, name);
        const kind = kindOf(path);
        if (kind === undefined) return;
        if (event === "change" && watchers.has(path)) return;
        refreshChild(path, event === "rename");
        changed(kind);
      });
    } catch (error) {
      reportWatchLimit(error, failed);
      return;
    }
    watchers.set(directory, watcher);
    watcher.on("error", (error) => {
      if (watchers.get(directory) === watcher) remove(directory);
      reportWatchLimit(error, failed);
    });
    refresh(directory);
  };
  attach(root);
  if (!watchers.has(root)) return undefined;
  return { close: () => remove(root) };
}

export function reportWatchLimit(
  error: unknown,
  failed: (detail: string) => void,
) {
  if (
    error instanceof Error &&
    "code" in error &&
    ["ENOSPC", "EMFILE", "ENFILE"].includes(String(error.code))
  )
    failed(error.message);
}

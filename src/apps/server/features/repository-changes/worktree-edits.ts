import { type FSWatcher, lstatSync, watch } from "node:fs";
import { dirname, join } from "node:path";
import type {
  ChangesScope,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";

const watchedWorktrees = 4;
const watchedFolders = 128;
const busyReadLimit = 3;
const rememberedPaths = 1_000;
const canWatchFolders = process.platform !== "win32";

interface Read {
  edited: boolean;
  ended: boolean;
  settled: boolean;
  unchecked: number;
}

type WorktreeEdits = ReturnType<typeof followWorktree>;

export function acquireWorktreeEdits(
  git: GitCommandRunner,
  events: EnvironmentEventPublisher,
) {
  const worktrees = new Map<string, WorktreeEdits>();
  let closed = false;

  const followed = ({ repositoryId, worktreePath }: ChangesScope) => {
    const edits =
      worktrees.get(worktreePath) ??
      followWorktree(git, worktreePath, () =>
        events.publishChanged([repositoryId], "Worktree"),
      );
    worktrees.delete(worktreePath);
    worktrees.set(worktreePath, edits);
    const [oldest] = worktrees;
    if (worktrees.size > watchedWorktrees && oldest !== undefined) {
      worktrees.delete(oldest[0]);
      oldest[1].close();
    }
    return edits;
  };

  return {
    duringRead: async (
      scope: ChangesScope,
      read: () => Promise<RepositoryChanges>,
    ) => {
      if (!canWatchFolders || closed) return read();
      const edits = followed(scope);
      const finished = edits.readStarted();
      try {
        const changes = await read();
        edits.watchFoldersOf(changes);
        return changes;
      } finally {
        finished();
      }
    },
    close: () => {
      closed = true;
      for (const edits of worktrees.values()) edits.close();
      worktrees.clear();
    },
  };
}

function followWorktree(
  git: GitCommandRunner,
  worktreePath: string,
  publish: () => void,
) {
  const controller = new AbortController();
  const watchers = new Map<string, FSWatcher>();
  const ignoredByPath = new Map<string, boolean>();
  const touched = new Map<string, Set<Read>>();
  const reads = new Set<Read>();
  let announced = false;
  let busyReads = 0;
  let checking = false;

  const settle = (read: Read) => {
    if (!read.ended || read.settled) return;
    if (!read.edited && read.unchecked > 0) return;
    read.settled = true;
    busyReads = read.edited ? busyReads + 1 : 0;
  };

  const announce = () => {
    if (announced || busyReads >= busyReadLimit) return;
    announced = true;
    publish();
  };

  const visiblyEdited = () => {
    for (const read of reads) read.edited = true;
    announce();
  };

  const check = async () => {
    if (checking) return;
    checking = true;
    while (touched.size > 0) {
      const paths = [...touched.keys()];
      const ignored = await ignoredPaths(
        git,
        worktreePath,
        paths,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (ignoredByPath.size + paths.length > rememberedPaths)
        ignoredByPath.clear();
      for (const path of paths) {
        const visible = !ignored.has(path);
        ignoredByPath.set(path, !visible);
        for (const read of touched.get(path) ?? []) {
          read.unchecked -= 1;
          read.edited ||= visible;
          settle(read);
        }
        touched.delete(path);
      }
      if (ignored.size < paths.length) announce();
    }
    checking = false;
  };

  const edited = (folder: string, name: string | null) => {
    const unread = !announced && busyReads < busyReadLimit;
    if (name === ".git" || (reads.size === 0 && !unread)) return;
    if (name === null) return visiblyEdited();
    if (name === ".gitignore") ignoredByPath.clear();
    const path = folder === "." ? name : `${folder}/${name}`;
    const ignored = ignoredByPath.get(path);
    if (ignored === false) visiblyEdited();
    if (ignored !== undefined) return;
    const during = touched.get(path) ?? new Set<Read>();
    if (!touched.has(path)) {
      if (touched.size >= rememberedPaths) return;
      touched.set(path, during);
    }
    for (const read of reads) {
      if (during.has(read)) continue;
      during.add(read);
      read.unchecked += 1;
    }
    void check();
  };

  const watchFolder = (folder: string) => {
    try {
      const path = join(worktreePath, folder);
      const info = lstatSync(path, { bigint: true });
      if (!info.isDirectory()) return undefined;
      const identity = `${folder}\0${info.dev}:${info.ino}:${info.birthtimeNs}`;
      if (watchers.has(identity)) return identity;
      const watcher = watch(path, { persistent: false }, (_, name) =>
        edited(folder, name),
      );
      watchers.set(identity, watcher);
      watcher.on("error", () => {
        watcher.close();
        if (watchers.get(identity) === watcher) watchers.delete(identity);
      });
      return identity;
    } catch {
      return undefined;
    }
  };

  watchFolder(".");

  return {
    readStarted: () => {
      const read: Read = {
        edited: false,
        ended: false,
        settled: false,
        unchecked: 0,
      };
      reads.add(read);
      announced = false;
      return () => {
        reads.delete(read);
        read.ended = true;
        settle(read);
      };
    },
    watchFoldersOf: ({ unstaged, staged }: RepositoryChanges) => {
      if (controller.signal.aborted) return;
      const folders = new Set(["."]);
      for (const { path } of [...unstaged, ...staged]) {
        if (folders.size === watchedFolders) break;
        folders.add(dirname(path));
      }
      const current = new Set([...folders].map(watchFolder));
      for (const [identity, watcher] of watchers) {
        if (current.has(identity)) continue;
        watchers.delete(identity);
        watcher.close();
      }
    },
    close: () => {
      controller.abort();
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
    },
  };
}

async function ignoredPaths(
  git: GitCommandRunner,
  directory: string,
  paths: readonly string[],
  signal: AbortSignal,
) {
  try {
    const output = await runRepositoryGit(
      git,
      directory,
      ["check-ignore", "-z", "--stdin"],
      {
        exitCodes: [0, 1],
        input: paths.map((path) => `./${path}\0`).join(""),
        literalPathspecs: false,
        signal,
      },
    );
    const skipped = new Set(output.split("\0"));
    return new Set(paths.filter((path) => skipped.has(`./${path}`)));
  } catch {
    return new Set<string>();
  }
}

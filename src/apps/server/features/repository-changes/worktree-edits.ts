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
  const touched = new Set<string>();
  const reads = new Set<Read>();
  const undecided = new Set<Read>();
  let announced = false;
  let busyReads = 0;
  let checking = false;

  const visiblyEdited = (during: Iterable<Read>) => {
    for (const read of during) {
      if (read.ended && !read.edited) busyReads += 1;
      read.edited = true;
    }
    if (announced || busyReads >= busyReadLimit) return;
    announced = true;
    publish();
  };

  const check = async () => {
    if (checking) return;
    checking = true;
    while (touched.size > 0) {
      const paths = [...touched];
      const during = [...undecided];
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
        touched.delete(path);
        ignoredByPath.set(path, ignored.has(path));
      }
      if (touched.size === 0) undecided.clear();
      if (ignored.size < paths.length) visiblyEdited(during);
    }
    checking = false;
  };

  const edited = (folder: string, name: string | null) => {
    const unread = !announced && busyReads < busyReadLimit;
    if (name === ".git" || (reads.size === 0 && !unread)) return;
    if (name === null) return visiblyEdited(reads);
    if (name === ".gitignore") ignoredByPath.clear();
    const path = folder === "." ? name : `${folder}/${name}`;
    const ignored = ignoredByPath.get(path);
    if (ignored === false) visiblyEdited(reads);
    if (ignored !== undefined || touched.size >= rememberedPaths) return;
    touched.add(path);
    for (const read of reads) undecided.add(read);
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
      const read: Read = { edited: false, ended: false };
      reads.add(read);
      announced = false;
      return () => {
        reads.delete(read);
        read.ended = true;
        if (read.edited) busyReads += 1;
        else if (!undecided.has(read)) busyReads = 0;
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

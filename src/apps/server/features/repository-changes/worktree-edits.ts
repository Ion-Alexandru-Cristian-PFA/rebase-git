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
const announcementsBetweenChecks = 5;
const canWatchFolders = process.platform !== "win32";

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
      edits.readStarted(scope.amend);
      const changes = await read();
      edits.watchFoldersOf(changes);
      return changes;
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
  const ignored = new Set<string>();
  const touched = new Set<string>();
  const awaitedReads = new Set<boolean>();
  let announced = false;
  let announcements = 0;
  let checking = false;

  const listening = () =>
    !announced && announcements < announcementsBetweenChecks;

  const announce = () => {
    if (!listening() || controller.signal.aborted) return;
    announced = true;
    announcements += 1;
    for (const amend of [false, true]) awaitedReads.add(amend);
    touched.clear();
    publish();
  };

  const check = async () => {
    if (checking) return;
    checking = true;
    while (touched.size > 0) {
      const paths = [...touched];
      touched.clear();
      const skipped = await ignoredPaths(
        git,
        worktreePath,
        paths,
        controller.signal,
      );
      for (const path of skipped) {
        ignored.add(path);
        touched.delete(path);
      }
      if (skipped.size < paths.length) announce();
    }
    checking = false;
  };

  const edited = (folder: string, name: string | null) => {
    if (name === null) return announce();
    const path = folder === "." ? name : `${folder}/${name}`;
    if (!listening() || path === ".git" || ignored.has(path)) return;
    touched.add(path);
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
    readStarted: (amend: boolean) => {
      if (!awaitedReads.delete(amend)) announcements = 0;
      announced = false;
      ignored.clear();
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

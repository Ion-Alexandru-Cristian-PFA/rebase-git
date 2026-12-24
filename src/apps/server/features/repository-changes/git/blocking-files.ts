import { lstat, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  type ChangedFile,
  changesFailed,
  type MutateChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  fullListing,
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import { worktreeEntry } from "#server/repository/comparison/fingerprint.ts";

export async function requireNothingInTheWay(
  git: GitCommandRunner,
  directory: string,
  index: GitCommandOptions,
  {
    source,
    restored,
    selected,
  }: {
    readonly source: string | null;
    readonly restored: readonly string[];
    readonly selected: readonly string[];
  },
) {
  const replaced = new Set(selected);
  const blockers = await mapConcurrently(restored, async (path) => {
    const folder = await lstat(join(directory, path)).then(
      (info) => info.isDirectory(),
      () => false,
    );
    const entry = folder
      ? await runRepositoryGit(
          git,
          directory,
          source === null
            ? ["ls-files", "--stage", "--", path]
            : ["ls-tree", source, "--", path],
          index,
        )
      : "";
    const files = await changeIo(() =>
      blockingPaths(directory, path, entry.slice(0, 6)),
    );
    return files.find((file) => file !== path && !replaced.has(file));
  });
  const blocked = blockers.findIndex((blocker) => blocker !== undefined);
  if (blocked >= 0)
    throw changesFailed(
      "Conflict",
      `${blockers[blocked]} is in the way of ${restored[blocked]}. Move it first.`,
    );
}

export async function requireEditsSaved(
  git: GitCommandRunner,
  directory: string,
  staged: readonly ChangedFile[],
  selection: readonly string[],
) {
  const selected = new Set(selection);
  const files = staged.filter(({ path }) => selected.has(path));
  const originals = await filesOnDisk(
    directory,
    files.flatMap(({ path, previousPath, status }) =>
      status === "D" ? [path] : previousPath === null ? [] : [previousPath],
    ),
  );
  if (originals.length > 0) {
    const identity = (path: string) =>
      lstat(join(directory, path), { bigint: true }).then(
        ({ dev, ino }) => `${dev}:${ino}`,
        () => path,
      );
    const kept = new Set(
      await mapConcurrently(
        files.flatMap(({ path, status }) => (status === "D" ? [] : [path])),
        identity,
      ),
    );
    for (const path of originals)
      if (!kept.has(await identity(path)))
        throw changesFailed(
          "Conflict",
          `${path} would be overwritten. Move it first.`,
        );
  }
  const [hidden] = await filesOnDisk(
    directory,
    (await hiddenFiles(git, directory)).filter((path) => selected.has(path)),
  );
  if (hidden !== undefined)
    throw changesFailed(
      "Conflict",
      `${hidden} is marked assume-unchanged or skip-worktree, so Git hides its later edits. Remove the mark first.`,
    );
}

export async function filesOnDisk(directory: string, paths: readonly string[]) {
  const found = await changeIo(() =>
    mapConcurrently(paths, async (path) => {
      const entry = await worktreeEntry(directory, path);
      return entry?.path === path && !entry.info.isDirectory() ? [path] : [];
    }),
  );
  return found.flat();
}

export async function hiddenFiles(
  git: GitCommandRunner,
  directory: string,
  pathspecs: readonly string[] = [],
) {
  const entries = await runRepositoryGit(
    git,
    directory,
    ["ls-files", "-v", "-z", "--", ...pathspecs],
    { ...fullListing, literalPathspecs: false },
  );
  return entries
    .split("\0")
    .filter((entry) => /^[Sa-z] /.test(entry))
    .map((entry) => entry.slice(2));
}

export function requireWholeReplacements(
  action: MutateChanges["action"],
  files: readonly ChangedFile[],
  selection: readonly string[],
) {
  const selected = new Set(selection);
  const separable = new Set(
    files.flatMap(({ path, status }) =>
      action === "unstage" && (status === "A" || status === "R") ? [path] : [],
    ),
  );
  const changed = new Set(
    files.flatMap(({ path, previousPath }) =>
      previousPath === null ? [path] : [path, previousPath],
    ),
  );
  for (const path of changed) {
    const parent = parentFolders(path).find(
      (folder) =>
        changed.has(folder) &&
        (selected.has(folder)
          ? !selected.has(path)
          : selected.has(path) && !separable.has(path)),
    );
    if (parent !== undefined)
      throw changesFailed(
        "Conflict",
        `${parent} and ${path} replace each other. Select both.`,
      );
  }
}

export function parentFolders(path: string) {
  const parts = path.split("/");
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

export async function blockingPaths(
  directory: string,
  path: string,
  mode: string,
) {
  const entry = await worktreeEntry(directory, path);
  if (!entry) return [];
  if (!entry.info.isDirectory()) return [entry.path];
  if (mode === "160000") return [];
  const entries = await folderEntries(directory, path);
  return entries.filter((entry) => !entry.folder).map((entry) => entry.path);
}

export async function folderEntries(directory: string, path: string) {
  const entries = await readdir(join(directory, path), {
    recursive: true,
    withFileTypes: true,
  });
  return entries.map((child) => ({
    path: relative(directory, join(child.parentPath, child.name)).replaceAll(
      sep,
      "/",
    ),
    folder: child.isDirectory(),
  }));
}

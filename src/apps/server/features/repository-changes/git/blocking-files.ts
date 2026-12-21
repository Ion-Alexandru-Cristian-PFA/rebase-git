import { lstat, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  type ChangedFile,
  changesFailed,
  type RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  fullListing,
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  argumentGroups,
  mapConcurrently,
} from "#server/features/repository-changes/git/change-files.ts";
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

export async function requireOriginalPathsFree(
  git: GitCommandRunner,
  directory: string,
  { staged, unstaged }: RepositoryChanges,
  selection: readonly string[],
) {
  const selected = new Set(selection);
  const originals = staged
    .filter(({ path }) => selected.has(path))
    .flatMap(({ path, previousPath, status }) =>
      status === "D" ? [path] : previousPath === null ? [] : [previousPath],
    );
  const taken = new Set(unstaged.map((file) => file.path));
  const folders = new Set(originals.map((path) => `${path}/`));
  let occupied = originals.find((path) => taken.has(path));
  const present = await mapConcurrently(originals, (path) =>
    lstat(join(directory, path)).then(
      () => [path],
      () => [],
    ),
  );
  for (const paths of argumentGroups(present.flat())) {
    const untracked = await runRepositoryGit(
      git,
      directory,
      ["ls-files", "--others", "-z", "--", ...paths],
      fullListing,
    );
    occupied ??= untracked
      .split("\0")
      .find((path) => path !== "" && !folders.has(path));
  }
  if (occupied !== undefined)
    throw changesFailed(
      "Conflict",
      `${occupied} would be overwritten. Move it first.`,
    );
}

export function requireWholeReplacements(
  files: readonly ChangedFile[],
  selection: readonly string[],
) {
  const selected = new Set(selection);
  const changed = new Set(
    files.flatMap(({ path, previousPath }) =>
      previousPath === null ? [path] : [path, previousPath],
    ),
  );
  for (const path of changed) {
    const parent = parentFolders(path).find(
      (folder) =>
        changed.has(folder) && selected.has(folder) !== selected.has(path),
    );
    if (parent !== undefined)
      throw changesFailed(
        "Conflict",
        `${parent} and ${path} replace each other. Select both to discard them.`,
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
  const entries = await readdir(join(directory, path), {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((child) => !child.isDirectory())
    .map((child) =>
      relative(directory, join(child.parentPath, child.name)).replaceAll(
        sep,
        "/",
      ),
    );
}

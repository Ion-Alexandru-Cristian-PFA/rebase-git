import { lstat, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { changesFailed } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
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

import { basename, dirname, isAbsolute, join } from "node:path";
import {
  type RepositoryWorktreeLocation,
  type WorktreeLocation,
  WorktreeLocationApi,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  type GitCommandRunner,
  readGitCommonDirectory,
} from "#server/adapters/local-git/git-commands.ts";
import {
  type ConfigScope,
  readScopedConfig,
  type ScopedConfig,
  scopedValue,
} from "#server/adapters/local-git/git-config-scopes.ts";
import type { GitConfigSetting } from "#server/features/git-config-settings/git-config-setting.ts";
import type { EnvironmentPaths } from "#server/persistence/storage/environment-paths.ts";
import { readWorktrees } from "#server/repository/repository-access.ts";

export type WorktreePaths = Pick<EnvironmentPaths, "worktreesDirectory">;

const locationKey = "rebase.worktreeFolder";
type LocationConfig = ScopedConfig<typeof locationKey>;

export const worktreeLocationSetting: GitConfigSetting<
  typeof locationKey,
  WorktreeLocation,
  WorktreeLocation,
  RepositoryWorktreeLocation
> = {
  api: WorktreeLocationApi,
  keys: [locationKey],
  server: serverLocation,
  repository: (values) => ({
    repository: readLocation(values, "--local"),
    server: serverLocation(values),
  }),
  writes: (location) => ({
    [locationKey]: location === null ? null : written(location),
  }),
};

export async function readWorktreeFolder(
  git: GitCommandRunner,
  { worktreesDirectory }: WorktreePaths,
  directory: string,
) {
  const { repository, server } = worktreeLocationSetting.repository(
    await readScopedConfig(git, directory, worktreeLocationSetting),
  );
  if (repository?._tag === "Folder") return repository.path;
  const main = (await readWorktrees(git, directory)).find(
    (worktree) => worktree.main,
  );
  const root = main?.path ?? (await readGitCommonDirectory(git, directory));
  const project = basename(root).replace(/\.git$/, "");
  const location = repository ?? server;
  switch (location._tag) {
    case "Rebase":
      return join(worktreesDirectory, project);
    case "NextToProject":
      return join(dirname(root), `${project}.worktrees`);
    case "Folder":
      return join(location.path, project);
  }
}

function serverLocation(values: LocationConfig): WorktreeLocation {
  return readLocation(values, "--global") ?? { _tag: "Rebase" };
}

function readLocation(
  values: LocationConfig,
  scope: ConfigScope,
): WorktreeLocation | null {
  const value = scopedValue(values, scope, locationKey);
  if (value === "rebase") return { _tag: "Rebase" };
  if (value === "next-to-project") return { _tag: "NextToProject" };
  return value !== undefined && isAbsolute(value)
    ? { _tag: "Folder", path: value }
    : null;
}

function written(location: WorktreeLocation) {
  switch (location._tag) {
    case "Rebase":
      return "rebase";
    case "NextToProject":
      return "next-to-project";
    case "Folder":
      return location.path;
  }
}

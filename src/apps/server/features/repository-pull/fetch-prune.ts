import { FetchPruneApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { readScopedConfig } from "#server/adapters/local-git/git-config-scopes.ts";
import { booleanSetting } from "#server/features/git-config-settings/git-config-setting.ts";

const key = "fetch.prune";
const pruneByDefault = true;

export const fetchPruneSetting = booleanSetting(
  FetchPruneApi,
  key,
  pruneByDefault,
);

export async function defaultPruneArguments(
  git: GitCommandRunner,
  path: string,
) {
  const values = await readScopedConfig(git, path, fetchPruneSetting);
  return values.get(key)?.length ? [] : ["-c", `${key}=${pruneByDefault}`];
}

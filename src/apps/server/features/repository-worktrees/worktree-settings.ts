import {
  NewBranchWorktreeApi,
  SwitchToNewBranchApi,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { readScopedConfig } from "#server/adapters/local-git/git-config-scopes.ts";
import { booleanSetting } from "#server/features/git-config-settings/git-config-setting.ts";

export const newBranchWorktreeSetting = booleanSetting(
  NewBranchWorktreeApi,
  "rebase.newBranchWorktree",
  false,
);

export const switchToNewBranchSetting = booleanSetting(
  SwitchToNewBranchApi,
  "rebase.switchToNewBranch",
  true,
);

export async function createsBranchesInWorktrees(
  git: GitCommandRunner,
  directory: string,
) {
  const { repository, server } = newBranchWorktreeSetting.repository(
    await readScopedConfig(git, directory, newBranchWorktreeSetting),
  );
  return repository ?? server;
}

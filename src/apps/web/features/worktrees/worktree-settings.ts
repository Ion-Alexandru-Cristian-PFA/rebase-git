import { skipToken } from "@tanstack/react-query";
import {
  NewBranchWorktreeApi,
  SwitchToNewBranchApi,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import type { SelectSetting } from "#web/features/settings/setting-rows.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

const choices = [
  { label: "On", value: true },
  { label: "Off", value: false },
];

export const newBranchWorktreeSetting: SelectSetting<boolean> = {
  title: "Create branches in worktrees",
  action: "saveBranchSettings",
  api: NewBranchWorktreeApi,
  choices,
};

export const switchToNewBranchSetting: SelectSetting<boolean> = {
  title: "Switch to new branches and worktrees",
  action: "saveBranchSettings",
  api: SwitchToNewBranchApi,
  choices,
};

export function useNewBranchDefaults() {
  const inWorktree = useProjectChoice(newBranchWorktreeSetting);
  const follow = useProjectChoice(switchToNewBranchSetting);
  return {
    inWorktree: inWorktree.value ?? false,
    follow: follow.value ?? true,
    loading: inWorktree.loading || follow.loading,
  };
}

function useProjectChoice({ api }: SelectSetting<boolean>) {
  const repositoryId = useRepositoryScope()?.repositoryId;
  const { data, isPending } = useEnvironmentQuery(
    api.readRepository,
    repositoryId === undefined ? skipToken : { repositoryId },
    { changes: "refs" },
  );
  return { value: data?.repository ?? data?.server, loading: isPending };
}

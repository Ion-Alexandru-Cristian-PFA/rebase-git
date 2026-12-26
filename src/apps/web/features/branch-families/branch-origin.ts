import { BranchFamiliesApi } from "#contracts/branch-families/branch-families.contract.ts";
import { useExperiments } from "#web/features/experiments/experiments.tsx";
import type { StartPoint } from "#web/features/refs/ref-kinds.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

export function useBranchOrigin() {
  const { branchFamilies } = useExperiments();
  const arrange = useCommand(BranchFamiliesApi.arrange);
  return {
    followed: branchFamilies,
    record: (name: string, start: StartPoint | undefined) => {
      if (branchFamilies && start?.branch !== undefined)
        void arrange.run({
          names: [name],
          place: { _tag: "Parent", name: start.branch },
        });
    },
  };
}

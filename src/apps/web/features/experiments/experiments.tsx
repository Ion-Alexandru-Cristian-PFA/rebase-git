import { z } from "zod";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#web/components/ui/settings-layout.tsx";
import { Switch } from "#web/components/ui/switch.tsx";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const Experiments = z.object({
  branchDetails: z.boolean(),
  branchGroups: z.boolean(),
});
type Experiments = z.infer<typeof Experiments>;

const experiments = createStoredStore(
  "rebase:experiments:v1",
  (saved): Experiments =>
    Experiments.safeParse(saved).data ?? {
      branchDetails: false,
      branchGroups: false,
    },
  { followOtherWindows: true },
);

const saveExperiments = experiments.set;

export function useExperiments() {
  return useStore(experiments);
}

export function ExperimentalSettings() {
  const current = useExperiments();
  return (
    <SettingsPage title="Experimental">
      <SettingsSection>
        <SettingsRow
          description="Show each local branch with its pull request, worktree and commits."
          title="Detailed branches"
        >
          <Switch
            aria-label="Detailed branches"
            checked={current.branchDetails}
            onCheckedChange={(branchDetails) =>
              saveExperiments({ ...current, branchDetails })
            }
          />
        </SettingsRow>
        <SettingsRow
          description="Keep branches together under a name."
          title="Branch groups"
        >
          <Switch
            aria-label="Branch groups"
            checked={current.branchDetails && current.branchGroups}
            disabled={!current.branchDetails}
            onCheckedChange={(branchGroups) =>
              saveExperiments({ ...current, branchGroups })
            }
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}

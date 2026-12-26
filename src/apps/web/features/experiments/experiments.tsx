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
  branchFamilies: z.boolean(),
  branchGroups: z.boolean(),
});
type Experiments = z.infer<typeof Experiments>;

const experiments = createStoredStore(
  "rebase:experiments:v1",
  (saved): Experiments =>
    Experiments.safeParse(saved).data ?? {
      branchFamilies: false,
      branchGroups: true,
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
          description="Show local branches as cards, each under the branch it started from."
          title="Branch families"
        >
          <Switch
            aria-label="Branch families"
            checked={current.branchFamilies}
            onCheckedChange={(branchFamilies) =>
              saveExperiments({ ...current, branchFamilies })
            }
          />
        </SettingsRow>
        <SettingsRow
          description="Keep branches together under a name."
          title="Branch groups"
        >
          <Switch
            aria-label="Branch groups"
            checked={current.branchFamilies && current.branchGroups}
            disabled={!current.branchFamilies}
            onCheckedChange={(branchGroups) =>
              saveExperiments({ ...current, branchGroups })
            }
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}

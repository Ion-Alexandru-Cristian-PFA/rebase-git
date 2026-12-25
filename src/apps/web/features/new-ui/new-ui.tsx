import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#web/components/ui/settings-layout.tsx";
import { Switch } from "#web/components/ui/switch.tsx";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const newUiStore = createStoredStore(
  "rebase:new-ui:v1",
  (saved) => saved === true,
  { followOtherWindows: true },
);

export const usesNewUi = newUiStore.getSnapshot;
export const saveNewUi = newUiStore.set;

export function useNewUi() {
  return useStore(newUiStore);
}

export function ExperimentalSettings() {
  const newUi = useNewUi();
  return (
    <SettingsPage title="Experimental">
      <SettingsSection>
        <SettingsRow title="New UI">
          <Switch
            aria-label="New UI"
            checked={newUi}
            onCheckedChange={saveNewUi}
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}

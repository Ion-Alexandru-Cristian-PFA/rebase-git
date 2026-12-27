import { IconCopy } from "@tabler/icons-react";
import type { JSX } from "react";
import {
  type Editor,
  editors,
} from "#contracts/desktop-host/editors.contract.ts";
import type { DesktopUpdates } from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { buttonVariants } from "#web/components/ui/button.tsx";
import {
  SettingsLink,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#web/components/ui/settings-layout.tsx";
import { SettingsSelect } from "#web/components/ui/settings-select.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import { filesAreLocal, useEditor } from "#web/features/file-paths/editor.ts";
import { DesktopUpdateRows } from "#web/features/settings/desktop-update-rows.tsx";
import { VersionNumber } from "#web/features/settings/setting-rows.tsx";
import type { SettingsSectionId } from "#web/features/settings/settings-section-id.ts";
import {
  saveThemePreference,
  type ThemePreference,
  themePreferences,
  useThemePreference,
} from "#web/features/theme/theme.ts";
import { RebaseUpdateAction } from "#web/features/updates/update-dialog.tsx";
import { RebaseRing } from "#web/features/updates/update-ring.tsx";
import { useRebaseUpdate } from "#web/features/updates/use-rebase-update.ts";

const themeLabels: Record<ThemePreference, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};
const themeOptions = themePreferences.map((value) => ({
  label: themeLabels[value],
  value,
}));
const editorOptions = (Object.keys(editors) as Editor[]).map((value) => ({
  label: editors[value],
  value,
}));

export function settingsOpenerId(section: SettingsSectionId) {
  return `open-settings-${section}`;
}

export function GeneralSettings({
  desktopUpdates,
  productVersion,
  selectSection,
}: {
  readonly desktopUpdates: DesktopUpdates | undefined;
  readonly productVersion: string;
  readonly selectSection: (section: "licenses" | "diagnostics") => void;
}): JSX.Element {
  const themePreference = useThemePreference();
  const [editor, chooseEditor] = useEditor();
  return (
    <SettingsPage title="General">
      <SettingsSection>
        <SettingsRow title="Theme">
          <SettingsSelect
            label="Theme"
            onValueChange={saveThemePreference}
            options={themeOptions}
            value={themePreference}
          />
        </SettingsRow>
        {filesAreLocal() ? (
          <SettingsRow title="Editor">
            <SettingsSelect
              label="Editor"
              onValueChange={chooseEditor}
              options={editorOptions}
              value={editor}
            />
          </SettingsRow>
        ) : null}
      </SettingsSection>
      <SettingsSection>
        {desktopUpdates === undefined ? (
          <CliVersionRow productVersion={productVersion} />
        ) : (
          <DesktopUpdateRows
            desktopUpdates={desktopUpdates}
            productVersion={productVersion}
          />
        )}
        <SettingsLink
          id={settingsOpenerId("licenses")}
          onOpen={() => selectSection("licenses")}
          title="Open source licenses"
        />
        <SettingsLink
          id={settingsOpenerId("diagnostics")}
          onOpen={() => selectSection("diagnostics")}
          title="Diagnostics"
        />
      </SettingsSection>
    </SettingsPage>
  );
}

function CliVersionRow({
  productVersion,
}: {
  readonly productVersion: string;
}) {
  const update = useRebaseUpdate(undefined, productVersion);
  const command = "rebase update";
  return (
    <SettingsRow
      title="Version"
      {...(update.version && { badge: `${update.version} available` })}
    >
      <VersionNumber version={productVersion} />
      {update.running ? (
        <RebaseRing update={update} />
      ) : update.offered ? (
        <RebaseUpdateAction update={update} />
      ) : update.version === undefined ? null : (
        <CopyPill
          value={command}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <code>{command}</code>
          <IconCopy
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
          />
        </CopyPill>
      )}
    </SettingsRow>
  );
}

import { type ComponentType, type JSX, useEffect, useRef } from "react";
import type { DesktopUpdates } from "#contracts/desktop-updates/desktop-updates.contract.ts";
import {
  GeneralSettings,
  settingsOpenerId,
} from "#web/features/settings/general-settings.tsx";
import {
  type SettingsSectionId,
  settingsParents,
} from "#web/features/settings/settings-section-id.ts";
import {
  type SettingsSectionContext,
  settingsSections,
} from "#web/features/settings/settings-sections.ts";
import { SettingsSidebar } from "#web/features/settings/settings-sidebar.tsx";

export function SettingsPanel({
  section,
  selectSection,
  closeSettings,
  desktopUpdates,
  productVersion,
}: {
  readonly section: SettingsSectionId;
  readonly selectSection: (section: SettingsSectionId) => void;
  readonly closeSettings: () => void;
  readonly desktopUpdates: DesktopUpdates | undefined;
  readonly productVersion: string;
}): JSX.Element {
  const Content: ComponentType<SettingsSectionContext> =
    settingsSections.find(({ id }) => id === section)?.Content ??
    GeneralSettings;
  const shown = useRef(section);
  useEffect(() => {
    const previous = shown.current;
    shown.current = section;
    if (settingsParents[previous] === section)
      document.getElementById(settingsOpenerId(previous))?.focus();
  }, [section]);

  return (
    <div className="flex h-full min-h-0">
      <SettingsSidebar
        closeSettings={closeSettings}
        section={section}
        selectSection={selectSection}
      />
      <main
        aria-label="Settings content"
        className="min-w-0 flex-1 overflow-y-auto rounded-none bg-repository [scrollbar-gutter:stable_both-edges]"
      >
        <Content
          desktopUpdates={desktopUpdates}
          productVersion={productVersion}
          selectSection={selectSection}
        />
      </main>
    </div>
  );
}

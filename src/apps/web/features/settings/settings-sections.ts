import {
  IconActivity,
  IconDatabase,
  IconFlask,
  IconGitBranch,
  IconKeyboard,
  IconLicense,
  IconSettings,
  type TablerIcon,
} from "@tabler/icons-react";
import type { ComponentType } from "react";
import type { DesktopUpdates } from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { DiagnosticsSettings } from "#web/features/diagnostics/diagnostics-settings.tsx";
import { ExperimentalSettings } from "#web/features/experiments/experiments.tsx";
import { GeneralSettings } from "#web/features/settings/general-settings.tsx";
import { HistoryStorageSettings } from "#web/features/settings/history-storage-settings.tsx";
import { LicensesSettings } from "#web/features/settings/licenses-settings.tsx";
import type { SettingsSectionId } from "#web/features/settings/settings-section-id.ts";
import { SourceControlSettings } from "#web/features/settings/source-control-settings.tsx";
import { ShortcutSettings } from "#web/features/shortcuts/shortcuts.tsx";

export interface SettingsSectionContext {
  readonly desktopUpdates: DesktopUpdates | undefined;
  readonly productVersion: string;
  readonly selectSection: (section: SettingsSectionId) => void;
}

interface SettingsSectionDefinition {
  readonly id: SettingsSectionId;
  readonly label: string;
  readonly icon: TablerIcon;
  readonly Content: ComponentType<SettingsSectionContext>;
}

export const settingsSections: readonly SettingsSectionDefinition[] = [
  {
    id: "general",
    label: "General",
    icon: IconSettings,
    Content: GeneralSettings,
  },
  {
    id: "source-control",
    label: "Source control",
    icon: IconGitBranch,
    Content: SourceControlSettings,
  },
  {
    id: "history-storage",
    label: "History storage",
    icon: IconDatabase,
    Content: HistoryStorageSettings,
  },
  {
    id: "shortcuts",
    label: "Shortcuts",
    icon: IconKeyboard,
    Content: ShortcutSettings,
  },
  {
    id: "experimental",
    label: "Experimental",
    icon: IconFlask,
    Content: ExperimentalSettings,
  },
  {
    id: "licenses",
    label: "Licenses",
    icon: IconLicense,
    Content: LicensesSettings,
  },
  {
    id: "diagnostics",
    label: "Diagnostics",
    icon: IconActivity,
    Content: DiagnosticsSettings,
  },
];

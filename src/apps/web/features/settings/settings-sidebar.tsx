import { IconArrowLeft } from "@tabler/icons-react";
import type { JSX } from "react";
import {
  type SettingsSectionId,
  settingsParents,
} from "#web/features/settings/settings-section-id.ts";
import { settingsSections } from "#web/features/settings/settings-sections.ts";

export function SettingsSidebar({
  closeSettings,
  section,
  selectSection,
}: {
  readonly closeSettings: () => void;
  readonly section: SettingsSectionId;
  readonly selectSection: (section: SettingsSectionId) => void;
}): JSX.Element {
  const highlighted = settingsParents[section] ?? section;
  const listedSections = settingsSections.filter(
    ({ id }) => settingsParents[id] === undefined,
  );

  return (
    <nav
      aria-label="Settings"
      className="flex h-full w-48 shrink-0 flex-col overflow-hidden border-sidebar-border/50 border-r bg-sidebar text-sidebar-foreground md:w-64"
    >
      <div className="flex h-11 shrink-0 items-center px-4">
        <h1 className="text-heading font-semibold text-sidebar-accent-foreground">
          Settings
        </h1>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-3">
        {listedSections.map((item) => {
          const Icon = item.icon;
          const selected = item.id === highlighted;

          return (
            <button
              aria-current={selected ? "page" : undefined}
              className={navItem}
              key={item.id}
              onClick={() => selectSection(item.id)}
              type="button"
            >
              <Icon aria-hidden="true" className="size-4" />
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="shrink-0 px-2 pb-2">
        <button className={navItem} onClick={closeSettings} type="button">
          <IconArrowLeft aria-hidden="true" className="size-4" />
          Back
        </button>
      </div>
    </nav>
  );
}

const navItem =
  "flex h-8 w-full items-center gap-3 rounded-control px-3 text-left text-body text-muted-foreground outline-none hover:bg-sidebar-accent/45 hover:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground focus-ring";

import type { ReactNode } from "react";

export function ApplicationLayout({
  sidebar,
  repositorySettings,
  settings,
  children,
}: {
  readonly sidebar: ReactNode;
  readonly repositorySettings: ReactNode;
  readonly settings: ReactNode;
  readonly children: ReactNode;
}) {
  const settingsOpen = settings !== undefined;
  const repositorySettingsOpen = repositorySettings !== undefined;
  return (
    <div className="h-svh min-h-80 w-full overflow-hidden bg-background">
      <section
        aria-label="Rebase application"
        className="h-full overflow-hidden bg-background"
      >
        <div className={`h-full ${settingsOpen ? "hidden" : ""}`}>
          <div className="flex h-full min-h-0">
            <div className="w-12 shrink-0">{sidebar}</div>
            <div className="h-full min-w-0 flex-1">
              <div
                className={`h-full ${repositorySettingsOpen ? "hidden" : ""}`}
                inert={repositorySettingsOpen}
              >
                {children}
              </div>
              {repositorySettings}
            </div>
          </div>
        </div>
        {settings}
      </section>
    </div>
  );
}

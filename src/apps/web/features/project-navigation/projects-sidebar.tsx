import { IconFolderOpen, IconSettings } from "@tabler/icons-react";
import { type JSX, useRef } from "react";
import type { RepositoryCatalogEntry } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { useCommands } from "#web/features/commands/commands.ts";
import { GitUpdateButton } from "#web/features/git-installation/git-installation.tsx";
import { useStatusToast } from "#web/features/notifications/notifications.tsx";
import {
  type ProjectActions,
  ProjectList,
} from "#web/features/project-navigation/project-list.tsx";
import {
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

export type OpenRepository = Pick<
  RepositoryCatalogEntry,
  "color" | "id" | "logicalRepositoryId" | "name" | "path"
> & { readonly label: string };

export interface ProjectsNavigation {
  readonly openRepositories: readonly OpenRepository[];
  readonly selectedRepositoryId: string | undefined;
  readonly repositorySettingsId: string | undefined;
  readonly workspaceView: "open-project" | "repository";
}

export function ProjectsSidebar({
  closeRepository,
  moveRepository,
  navigation,
  openProject,
  openSettings,
  openRepositorySettings,
  selectRepository,
}: {
  readonly closeRepository: (repository: OpenRepository) => () => void;
  readonly moveRepository: ProjectActions["move"];
  readonly navigation: ProjectsNavigation;
  readonly openProject: () => void;
  readonly openSettings: () => void;
  readonly openRepositorySettings: ProjectActions["openSettings"];
  readonly selectRepository: ProjectActions["select"];
}): JSX.Element {
  const toast = useStatusToast();
  const { status: environmentStatus } = useEnvironment();
  const projects =
    environmentStatus.connectionState === "PairingRequired"
      ? []
      : navigation.openRepositories;
  const openProjectRef = useRef<HTMLButtonElement>(null);
  const settingsRef = useRef<HTMLButtonElement>(null);
  const disabled = environmentStatus.availability === "unavailable";
  useShortcut("project", openProjectRef, (index) => {
    const project = projects[index];
    if (project !== undefined && !disabled) selectRepository(project);
  });
  useShortcut("openProject", openProjectRef, openProject);
  useShortcut("settings", settingsRef);
  useCommands("project", () =>
    disabled
      ? []
      : projects
          .filter(({ id }) => id !== navigation.selectedRepositoryId)
          .map((project) => ({
            id: `project.${project.id}`,
            label: `Open ${project.label}`,
            enabled: true,
            run: () => selectRepository(project),
          })),
  );
  const openingProject =
    navigation.workspaceView === "open-project" &&
    navigation.repositorySettingsId === undefined;
  return (
    <nav
      aria-label="Projects"
      className="flex h-full min-h-0 flex-col overflow-hidden border-sidebar-border/50 border-r bg-sidebar text-sidebar-foreground"
    >
      <button
        type="button"
        aria-current={openingProject ? "page" : undefined}
        aria-label="Open project"
        className={`mx-auto mt-1 grid size-10 shrink-0 place-items-center rounded-control text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-ring ${openingProject ? "bg-sidebar-accent text-sidebar-accent-foreground" : ""}`}
        onClick={openProject}
        aria-keyshortcuts={shortcutAria("openProject")}
        ref={openProjectRef}
      >
        <IconFolderOpen aria-hidden="true" className="size-5" />
      </button>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span className="sr-only" role="status">
          {environmentStatus.status}
        </span>
        <ProjectList
          actions={{
            select: selectRepository,
            openSettings: openRepositorySettings,
            move: moveRepository,
            close: (repository) =>
              toast.success(
                "closeProject",
                `Closed ${repository.label}`,
                closeRepository(repository),
              ),
          }}
          currentId={
            navigation.repositorySettingsId ??
            (navigation.workspaceView === "repository"
              ? navigation.selectedRepositoryId
              : undefined)
          }
          disabled={disabled}
          focusWhenEmpty={() => openProjectRef.current?.focus()}
          projects={projects}
          settingsId={navigation.repositorySettingsId}
        />
      </div>
      <GitUpdateButton openingProject={openingProject} />
      <button
        aria-keyshortcuts={shortcutAria("settings")}
        aria-label="Settings"
        className="mx-auto mb-3 grid size-10 shrink-0 place-items-center rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring"
        onClick={openSettings}
        ref={settingsRef}
        type="button"
      >
        <IconSettings aria-hidden="true" className="size-5" />
      </button>
    </nav>
  );
}

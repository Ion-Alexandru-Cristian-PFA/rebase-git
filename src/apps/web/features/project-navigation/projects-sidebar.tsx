import {
  IconFolderOpen,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconSearch,
  IconSettings,
} from "@tabler/icons-react";
import {
  type JSX,
  type KeyboardEvent,
  type RefObject,
  useRef,
  useState,
} from "react";
import type { RepositoryCatalogEntry } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { FilterInput } from "#web/components/ui/input.tsx";
import { useCommands } from "#web/features/commands/commands.ts";
import { useStatusToast } from "#web/features/notifications/notifications.tsx";
import {
  type ProjectActions,
  ProjectList,
  type ProjectListProps,
} from "#web/features/project-navigation/project-list.tsx";
import { distinctInitials } from "#web/features/repository-catalog/repository-badge.tsx";
import {
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useRefocus } from "#web/lib/focus.ts";
import {
  type EnvironmentStatus,
  useEnvironment,
} from "#web/platform/query/environment-context.tsx";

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
  collapsed,
  collapse,
  expand,
  moveRepository,
  navigation,
  openProject,
  openSettings,
  openRepositorySettings,
  selectRepository,
}: {
  readonly closeRepository: (repository: OpenRepository) => () => void;
  readonly collapsed: boolean;
  readonly collapse?: (() => void) | undefined;
  readonly expand?: (() => void) | undefined;
  readonly moveRepository: ProjectActions["move"];
  readonly navigation: ProjectsNavigation;
  readonly openProject: () => void;
  readonly openSettings: () => void;
  readonly openRepositorySettings: ProjectActions["openSettings"];
  readonly selectRepository: ProjectActions["select"];
}): JSX.Element {
  const [filterQuery, setFilterQuery] = useState("");
  const toast = useStatusToast();
  const { status: environmentStatus } = useEnvironment();
  const projects =
    environmentStatus.connectionState === "PairingRequired"
      ? []
      : navigation.openRepositories;
  const openProjectRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  useRefocus(collapsed, () => toggleRef.current?.focus());
  const disabled = environmentStatus.availability === "unavailable";
  useShortcut("project", openProjectRef, (index) => {
    const project = projects[index];
    if (project !== undefined && !disabled) selectRepository(project);
  });
  useShortcut("openProject", openProjectRef, openProject);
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
  const frame = {
    environmentStatus,
    list: {
      actions: {
        select: selectRepository,
        openSettings: openRepositorySettings,
        move: moveRepository,
        close: (repository: OpenRepository) =>
          toast.success(
            "closeProject",
            `Closed ${repository.label}`,
            closeRepository(repository),
          ),
      },
      currentId:
        navigation.repositorySettingsId ??
        (navigation.workspaceView === "repository"
          ? navigation.selectedRepositoryId
          : undefined),
      disabled,
      focusWhenEmpty: () => openProjectRef.current?.focus(),
      initials: distinctInitials(projects.map(({ label }) => label)),
      projects,
    },
    openProject,
    openProjectRef,
    openingProject:
      navigation.workspaceView === "open-project" &&
      navigation.repositorySettingsId === undefined,
    openSettings,
    toggleRef,
  };

  return (
    <nav
      aria-label="Projects"
      className="flex h-full min-h-0 flex-col overflow-hidden border-sidebar-border/50 border-r bg-sidebar text-sidebar-foreground"
    >
      {collapsed ? (
        <CollapsedProjectsSidebar {...frame} expand={expand} />
      ) : (
        <ExpandedProjectsSidebar
          {...frame}
          collapse={collapse}
          filterQuery={filterQuery}
          setFilterQuery={setFilterQuery}
        />
      )}
    </nav>
  );
}

interface SidebarFrame {
  readonly environmentStatus: EnvironmentStatus;
  readonly list: ProjectListProps;
  readonly openProject: () => void;
  readonly openProjectRef: RefObject<HTMLButtonElement | null>;
  readonly openingProject: boolean;
  readonly openSettings: () => void;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
}

function ExpandedProjectsSidebar({
  collapse,
  environmentStatus,
  filterQuery,
  list,
  openProject,
  openProjectRef,
  openingProject,
  openSettings,
  setFilterQuery,
  toggleRef,
}: SidebarFrame & {
  readonly collapse: (() => void) | undefined;
  readonly filterQuery: string;
  readonly setFilterQuery: (query: string) => void;
}) {
  const projects = filterProjects(list.projects, filterQuery);
  const onFilterKey = (event: KeyboardEvent) => {
    const [first] = projects;
    if (event.nativeEvent.isComposing || filterQuery === "") return;
    if (event.key !== "Enter" || first === undefined || list.disabled) return;
    event.preventDefault();
    list.actions.select(first);
  };
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2 px-3">
        <h1 className="sr-only">Projects</h1>
        <div className="relative min-w-0 flex-1">
          <IconSearch
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <FilterInput
            aria-label="Filter projects"
            className="pl-9"
            onChange={(event) => setFilterQuery(event.target.value)}
            onClear={() => setFilterQuery("")}
            onKeyDown={onFilterKey}
            placeholder="Filter projects"
            value={filterQuery}
          />
        </div>
        <Button
          aria-current={openingProject ? "page" : undefined}
          aria-label="Open project"
          className={`!size-7.5 shrink-0 border-0 ${openingProject ? "bg-sidebar-accent text-sidebar-accent-foreground" : ""}`}
          onClick={openProject}
          aria-keyshortcuts={shortcutAria("openProject")}
          ref={openProjectRef}
          size="icon"
          variant="ghost"
        >
          <IconFolderOpen aria-hidden="true" />
        </Button>
        <Button
          aria-label="Collapse Projects sidebar"
          className="shrink-0"
          onClick={collapse}
          ref={toggleRef}
          size="icon"
          variant="ghost"
        >
          <IconLayoutSidebarLeftCollapse aria-hidden="true" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="px-2 py-1.5">
          <span
            className={
              environmentStatus.availability === "available"
                ? "sr-only"
                : `block truncate px-2.5 py-2 text-body ${environmentStatus.availability === "unavailable" ? "text-destructive" : "text-muted-foreground"}`
            }
            role="status"
          >
            {environmentStatus.status}
          </span>
          <ProjectList {...list} projects={projects} />
          {projects.length === 0 && filterQuery.trim() !== "" ? (
            <p
              className="px-2.5 py-2 text-body text-muted-foreground"
              role="status"
            >
              No projects
            </p>
          ) : null}
        </div>
      </div>
      <SidebarSettings openSettings={openSettings} />
    </>
  );
}

function CollapsedProjectsSidebar({
  environmentStatus,
  expand,
  list,
  openProject,
  openProjectRef,
  openingProject,
  openSettings,
  toggleRef,
}: SidebarFrame & { readonly expand: (() => void) | undefined }) {
  return (
    <>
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
        <ProjectList {...list} collapsed />
      </div>
      {expand === undefined ? null : (
        <button
          type="button"
          aria-label="Expand Projects sidebar"
          className={`mx-auto mb-1 grid size-10 shrink-0 place-items-center rounded-control outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring ${environmentStatus.availability === "unavailable" ? "text-destructive" : "text-muted-foreground"}`}
          onClick={expand}
          ref={toggleRef}
        >
          <IconLayoutSidebarLeftExpand aria-hidden="true" className="size-5" />
        </button>
      )}
      <SidebarSettings collapsed openSettings={openSettings} />
    </>
  );
}

function filterProjects(projects: readonly OpenRepository[], query: string) {
  const text = query.trim().toLocaleLowerCase();
  return text === ""
    ? projects
    : projects.filter(({ label }) => label.toLocaleLowerCase().includes(text));
}

function SidebarSettings({
  collapsed = false,
  openSettings,
}: {
  readonly collapsed?: boolean;
  readonly openSettings: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useShortcut("settings", button);
  const shortcut = {
    ref: button,
    "aria-keyshortcuts": shortcutAria("settings"),
  };
  if (collapsed) {
    return (
      <button
        {...shortcut}
        type="button"
        aria-label="Settings"
        className="mx-auto mb-3 grid size-10 shrink-0 place-items-center rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring"
        onClick={openSettings}
      >
        <IconSettings aria-hidden="true" className="size-5" />
      </button>
    );
  }
  return (
    <button
      {...shortcut}
      type="button"
      className="mx-2 mb-2 grid h-11 shrink-0 grid-cols-[1.875rem_minmax(0,1fr)] items-center gap-2.5 rounded-control pl-2.5 text-left text-body text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring"
      onClick={openSettings}
    >
      <IconSettings
        aria-hidden="true"
        className="size-4.5 justify-self-center"
      />
      Settings
    </button>
  );
}

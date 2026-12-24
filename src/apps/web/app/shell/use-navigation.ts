import { useEffect, useReducer } from "react";
import { z } from "zod";
import {
  RepositoryId,
  RepositoryPath,
} from "#contracts/git/git-values.contract.ts";
import type { ProjectsNavigation } from "#web/features/project-navigation/projects-sidebar.tsx";
import { useRepositoryCatalog } from "#web/features/repository-catalog/use-repository-catalog.ts";
import type { SettingsSectionId } from "#web/features/settings/settings-section-id.ts";
import { distinctLabels } from "#web/lib/distinct-labels.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useStoredStore } from "#web/platform/store/stored-store.ts";

const savedProjects = z.object({
  openRepositoryIds: z.array(RepositoryId),
  selectedRepositoryId: RepositoryId.optional(),
  worktreePaths: z.record(RepositoryId, RepositoryPath),
});

interface OpenProjects {
  readonly openRepositoryIds: readonly string[];
  readonly selectedRepositoryId: string | undefined;
  readonly worktreePaths: Readonly<Record<string, string>>;
}

function decodeProjects(value: unknown): OpenProjects {
  const saved = savedProjects.safeParse(value);
  if (!saved.success)
    return {
      openRepositoryIds: [],
      worktreePaths: {},
      selectedRepositoryId: undefined,
    };
  const { openRepositoryIds, selectedRepositoryId, worktreePaths } = saved.data;
  return {
    openRepositoryIds: [...new Set(openRepositoryIds)],
    selectedRepositoryId:
      selectedRepositoryId !== undefined &&
      openRepositoryIds.includes(selectedRepositoryId)
        ? selectedRepositoryId
        : undefined,
    worktreePaths,
  };
}

interface NavigationView {
  readonly workspaceView: ProjectsNavigation["workspaceView"];
  readonly settingsSection: SettingsSectionId | undefined;
  readonly repositorySettingsId: ProjectsNavigation["repositorySettingsId"];
  readonly openProjectRequest: number;
}

interface NavigationState extends NavigationView {
  readonly projects: OpenProjects;
}

interface Place {
  readonly repositoryId?: string | undefined;
  readonly worktreePath?: string | undefined;
  readonly settingsSection?: SettingsSectionId | undefined;
  readonly repositorySettingsId?: string | undefined;
}

export interface Navigation extends NavigationView, ProjectsNavigation {
  readonly worktreePaths: OpenProjects["worktreePaths"];
}

export type NavigationAction =
  | { readonly type: "show-open-project" }
  | {
      readonly type: "open-repository";
      readonly repository: { readonly id: string };
    }
  | { readonly type: "close-repository"; readonly repositoryId: string }
  | {
      readonly type: "restore-repository";
      readonly repositoryId: string;
      readonly index: number;
      readonly selected: boolean;
    }
  | {
      readonly type: "move-repository";
      readonly repositoryId: string;
      readonly targetId: string;
    }
  | { readonly type: "visit"; readonly place: Place }
  | {
      readonly type: "switch-worktree";
      readonly repositoryId: string;
      readonly worktreePath: string;
    }
  | {
      readonly type: "show-settings";
      readonly section: SettingsSectionId | undefined;
    }
  | {
      readonly type: "show-repository-settings";
      readonly repositoryId: string | undefined;
    };

export type Navigate = (action: NavigationAction) => void;

export function useNavigation() {
  const { environmentId } = useEnvironment();
  const { repositories } = useRepositoryCatalog();
  const store = useStoredStore(
    `rebase:projects:v1:${environmentId}`,
    decodeProjects,
  );
  const [state, navigate] = useReducer(
    reduceNavigation,
    store.getSnapshot(),
    initialNavigation,
  );
  const { projects, ...view } = state;
  useEffect(() => {
    if (environmentId !== undefined) store.set(projects);
  }, [store, environmentId, projects]);
  const { openRepositoryIds, selectedRepositoryId, worktreePaths } = projects;
  const catalog = new Map(
    repositories.map((repository) => [repository.id, repository]),
  );
  const known = openRepositoryIds.flatMap((id) => catalog.get(id) ?? []);
  const labels = distinctLabels(known);
  const openRepositories = known.map((repository) => ({
    ...repository,
    label: labels.get(repository.path) ?? repository.name,
  }));
  const navigation: Navigation = {
    ...view,
    openRepositories,
    selectedRepositoryId,
    worktreePaths,
    workspaceView:
      selectedRepositoryId !== undefined && catalog.has(selectedRepositoryId)
        ? view.workspaceView
        : "open-project",
  };
  const closeRepository = (repositoryId: string) => {
    navigate({ type: "close-repository", repositoryId });
    return () =>
      navigate({
        type: "restore-repository",
        repositoryId,
        index: openRepositoryIds.indexOf(repositoryId),
        selected:
          navigation.workspaceView === "repository" &&
          selectedRepositoryId === repositoryId,
      });
  };
  return { navigation, navigate, closeRepository };
}

export function worktreePathFor(
  worktreePaths: Navigation["worktreePaths"],
  repository: { readonly id: string; readonly path: string },
) {
  return worktreePaths[repository.id] ?? repository.path;
}

export function reduceNavigation(
  navigation: NavigationState,
  action: NavigationAction,
): NavigationState {
  switch (action.type) {
    case "show-open-project":
      return {
        ...navigation,
        workspaceView: "open-project",
        repositorySettingsId: undefined,
        openProjectRequest: navigation.openProjectRequest + 1,
      };
    case "open-repository":
      return openRepository(navigation, action.repository.id);
    case "close-repository":
      return closeRepository(navigation, action.repositoryId);
    case "restore-repository":
      return restoreRepository(navigation, action);
    case "move-repository":
      return moveRepository(navigation, action.repositoryId, action.targetId);
    case "visit":
      return visit(navigation, action.place);
    case "switch-worktree":
      return {
        ...navigation,
        projects: {
          ...navigation.projects,
          worktreePaths: {
            ...navigation.projects.worktreePaths,
            [action.repositoryId]: action.worktreePath,
          },
        },
      };
    case "show-settings":
      return { ...navigation, settingsSection: action.section };
    case "show-repository-settings":
      return { ...navigation, repositorySettingsId: action.repositoryId };
  }
}

function openRepository(
  navigation: NavigationState,
  repositoryId: string,
): NavigationState {
  const { openRepositoryIds } = navigation.projects;
  return {
    ...navigation,
    projects: {
      ...navigation.projects,
      openRepositoryIds: openRepositoryIds.includes(repositoryId)
        ? openRepositoryIds
        : [...openRepositoryIds, repositoryId],
      selectedRepositoryId: repositoryId,
    },
    workspaceView: "repository",
    repositorySettingsId: undefined,
  };
}

function closeRepository(
  navigation: NavigationState,
  repositoryId: string,
): NavigationState {
  const { projects } = navigation;
  const index = projects.openRepositoryIds.indexOf(repositoryId);
  const openRepositoryIds = projects.openRepositoryIds.filter(
    (id) => id !== repositoryId,
  );
  const selectedRepositoryId =
    projects.selectedRepositoryId === repositoryId
      ? neighborAt(openRepositoryIds, index)
      : projects.selectedRepositoryId;
  return {
    ...navigation,
    projects: { ...projects, openRepositoryIds, selectedRepositoryId },
    workspaceView:
      selectedRepositoryId === undefined
        ? "open-project"
        : navigation.workspaceView,
    repositorySettingsId:
      navigation.repositorySettingsId === repositoryId
        ? undefined
        : navigation.repositorySettingsId,
  };
}

function neighborAt(openRepositoryIds: readonly string[], index: number) {
  return openRepositoryIds[index] ?? openRepositoryIds[index - 1];
}

function restoreRepository(
  navigation: NavigationState,
  {
    repositoryId,
    index,
    selected,
  }: Extract<NavigationAction, { readonly type: "restore-repository" }>,
): NavigationState {
  const { projects } = navigation;
  if (projects.openRepositoryIds.includes(repositoryId)) return navigation;
  const restored = {
    ...navigation,
    projects: {
      ...projects,
      openRepositoryIds: projects.openRepositoryIds.toSpliced(
        index,
        0,
        repositoryId,
      ),
    },
  };
  const neighbor = neighborAt(projects.openRepositoryIds, index);
  return selected && projects.selectedRepositoryId === neighbor
    ? openRepository(restored, repositoryId)
    : restored;
}

function moveRepository(
  navigation: NavigationState,
  repositoryId: string,
  targetId: string,
): NavigationState {
  const { projects } = navigation;
  const ids = projects.openRepositoryIds;
  const from = ids.indexOf(repositoryId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return navigation;
  return {
    ...navigation,
    projects: {
      ...projects,
      openRepositoryIds: ids.toSpliced(from, 1).toSpliced(to, 0, repositoryId),
    },
  };
}

function visit(
  navigation: NavigationState,
  { repositoryId, worktreePath, settingsSection, repositorySettingsId }: Place,
): NavigationState {
  if (repositoryId === undefined)
    return {
      ...navigation,
      workspaceView: "open-project",
      settingsSection,
      repositorySettingsId,
    };
  const opened = openRepository(navigation, repositoryId);
  const worktreePaths = { ...opened.projects.worktreePaths };
  delete worktreePaths[repositoryId];
  if (worktreePath !== undefined) worktreePaths[repositoryId] = worktreePath;
  return {
    ...opened,
    projects: { ...opened.projects, worktreePaths },
    settingsSection,
    repositorySettingsId,
  };
}

export function initialNavigation(
  projects = decodeProjects(null),
): NavigationState {
  return {
    projects,
    workspaceView:
      projects.selectedRepositoryId === undefined
        ? "open-project"
        : "repository",
    settingsSection: undefined,
    repositorySettingsId: undefined,
    openProjectRequest: 0,
  };
}

import { skipToken } from "@tanstack/react-query";
import { EnvironmentFilesystemApi } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import { SourceControlApi } from "#contracts/source-control/source-control.contract.ts";
import {
  cloneGroups,
  type FolderItem,
  folderPath,
  type OpenProjectKeyboardItem,
  projectItems,
  urlSource,
} from "#web/features/open-project/open-project-state.ts";
import { useRepositoryCatalog } from "#web/features/repository-catalog/use-repository-catalog.ts";
import { directoryListingError } from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

const noHosts = [] as const;
const noProjects = [] as const;
const projectsShownWithoutQuery = 10;

export function useOpenProjectResults(
  query: string,
  showAllProjects: boolean,
  collapsedGroupIds: ReadonlySet<string>,
) {
  const { repositories, loaded } = useRepositoryCatalog();
  const { availability, connectionState } = useEnvironment().status;
  const hosts = useEnvironmentQuery(SourceControlApi.cloneable, undefined, {
    changes: "none",
    refetchOnWindowFocus: false,
  });
  const groups = cloneGroups(hosts.data ?? noHosts, query);
  const pastedUrl = urlSource(query);
  const path = folderPath(query);
  const directory = useEnvironmentQuery(
    EnvironmentFilesystemApi.listDirectory,
    path === undefined ? skipToken : { path },
    { changes: "none", staleTime: 0, refetchOnWindowFocus: false },
  );
  const found = directory.isError ? undefined : directory.data;
  const allProjects =
    connectionState === "PairingRequired"
      ? noProjects
      : projectItems(repositories, "");
  const known = allProjects.filter(
    ({ repository }) => repository.path === found?.repositoryPath,
  );
  const matchingProjects =
    known.length > 0
      ? known
      : connectionState === "PairingRequired"
        ? noProjects
        : projectItems(repositories, query);
  const folder: FolderItem | undefined =
    found === undefined || known.length > 0
      ? undefined
      : { key: "folder", folder: found };
  const projects =
    showAllProjects || query.trim().length > 0
      ? matchingProjects
      : matchingProjects.slice(0, projectsShownWithoutQuery);
  const keyboardItems: readonly OpenProjectKeyboardItem[] = [
    ...(pastedUrl === undefined
      ? []
      : [{ key: pastedUrl.key, source: pastedUrl }]),
    ...(folder === undefined ? [] : [folder]),
    ...(availability === "available" ? projects : []),
    ...groups
      .filter(({ id }) => !collapsedGroupIds.has(id))
      .flatMap(({ sources }) =>
        sources.map((source) => ({ key: source.key, source })),
      ),
  ];
  const hasCloneSources = groups.some(({ sources }) => sources.length > 0);

  return {
    recentPath: allProjects[0]?.repository.path,
    firstRun:
      loaded &&
      availability === "available" &&
      repositories.length === 0 &&
      query === "",
    folder,
    folderLoading: directory.isLoading,
    folderError: directory.isError
      ? directoryListingError(directory.error)
      : undefined,
    projects,
    hiddenProjectCount: matchingProjects.length - projects.length,
    groups,
    pastedUrl,
    keyboardItems,
    hasCloneSources,
  };
}

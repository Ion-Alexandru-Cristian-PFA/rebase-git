import {
  type JSX,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import type { RepositoryFilesystemHost } from "#contracts/desktop-host/desktop-host.contract.ts";
import type { DesktopUpdates } from "#contracts/desktop-updates/desktop-updates.contract.ts";
import {
  type RememberedRepository,
  RepositoryCatalogApi,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import type {
  LocalEnvironmentSession,
  LocalEnvironmentSessionState,
} from "#web/app/environment/local-environment-session.ts";
import { AddressBar } from "#web/app/shell/address.tsx";
import { ApplicationLayout } from "#web/app/shell/application-layout.tsx";
import { ClosableScreen } from "#web/app/shell/closable-screen.tsx";
import {
  ConnectionRefused,
  environmentSessionStatus,
} from "#web/app/shell/environment-session-status.tsx";
import {
  RepositorySelectionProvider,
  useSelectedWorktree,
} from "#web/app/shell/repository-selection-provider.tsx";
import {
  RepositorySettingsView,
  SettingsScreen,
} from "#web/app/shell/settings-screen.tsx";
import {
  type Navigate,
  type Navigation,
  useNavigation,
} from "#web/app/shell/use-navigation.ts";
import { RepositoryWorkspace } from "#web/app/workspace/repository-workspace.tsx";
import { lazyScreen } from "#web/components/ui/lazy-content.tsx";
import {
  NotificationsProvider,
  useErrorToast,
} from "#web/features/notifications/notifications.tsx";
import { OpenProjectScreen } from "#web/features/open-project/open-project-screen.tsx";
import { ProjectsSidebar } from "#web/features/project-navigation/projects-sidebar.tsx";
import {
  catalogWith,
  useCatalogRepository,
} from "#web/features/repository-catalog/use-repository-catalog.ts";
import { repositorySelectionError } from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { settingsParents } from "#web/features/settings/settings-section-id.ts";
import { UpdateButton } from "#web/features/updates/update-button.tsx";
import { WorkspacePanelSessions } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";
import {
  unavailableRequests,
  unavailableSubscriptions,
} from "#web/platform/environment/environment-connection.ts";
import {
  EnvironmentProvider,
  useEnvironment,
} from "#web/platform/query/environment-context.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const SettingsPanel = lazyScreen(() =>
  import("#web/features/settings/settings-panel.tsx").then((module) => ({
    default: module.SettingsPanel,
  })),
);

interface OpenedRepository {
  readonly id: string;
}

interface ApplicationShellProps {
  readonly desktopUpdates: DesktopUpdates | undefined;
  readonly productVersion: string;
  readonly repositoryFilesystem: RepositoryFilesystemHost | undefined;
}

const refusals: ReadonlySet<LocalEnvironmentSessionState["_tag"]> = new Set([
  "PairingRequired",
  "AuthorizationFailed",
  "ProtocolMismatch",
]);

export function ApplicationShell({
  session,
  ...props
}: ApplicationShellProps & {
  readonly session: LocalEnvironmentSession;
}): JSX.Element {
  const state = useStore(session);
  const environmentId = useRetainedEnvironmentId(state);
  const connected = state._tag === "Connected";
  const requests = connected ? state.requests : unavailableRequests;
  const subscribe = connected ? state.subscribe : unavailableSubscriptions;
  const readable = connected;
  const writable = connected;
  const status = environmentSessionStatus(state);
  if (environmentId === undefined && refusals.has(state._tag))
    return <ConnectionRefused status={status} />;
  const environment = {
    environmentId,
    requests,
    subscribe,
    connected,
    readable,
    writable,
    status,
  };
  return (
    <EnvironmentProvider environment={environment}>
      <Shell
        key={environmentId}
        {...props}
        initialRepositoryPath={
          connected ? session.initialRepositoryPath : undefined
        }
      />
    </EnvironmentProvider>
  );
}

function Shell({
  desktopUpdates,
  productVersion,
  repositoryFilesystem,
  initialRepositoryPath,
}: ApplicationShellProps & {
  readonly initialRepositoryPath: string | undefined;
}): JSX.Element {
  const { navigation, navigate, closeRepository } = useNavigation();
  const { openRepository, showRemembered, showRepository } =
    useRepositoryOpening(navigate);
  const repositorySettingsId = useCatalogRepository(
    navigation.repositorySettingsId,
  )?.id;
  const selectedRepository = useCatalogRepository(
    navigation.selectedRepositoryId,
  );
  const currentWorktreePath = useSelectedWorktree(navigation);
  const showRepositorySettings = (repositoryId: string | undefined) =>
    navigate({ type: "show-repository-settings", repositoryId });
  const openGitSettings = (repositoryId?: string) =>
    repositoryId === undefined
      ? navigate({ type: "show-settings", section: "source-control" })
      : showRepositorySettings(repositoryId);
  const openNotifiedRepository = (
    repositoryId: string,
    worktreePath?: string,
  ) => {
    const repository = navigation.openRepositories.find(
      ({ id }) => id === repositoryId,
    );
    if (repository !== undefined) openRepository(repository, worktreePath);
  };
  return (
    <NotificationsProvider
      currentRepositoryId={
        navigation.workspaceView === "repository"
          ? navigation.selectedRepositoryId
          : undefined
      }
      currentWorktreePath={currentWorktreePath}
      openGitSettings={openGitSettings}
      openRepository={openNotifiedRepository}
      repositories={navigation.openRepositories.map(({ id, label }) => ({
        id,
        name: label,
      }))}
    >
      <InitialRepository path={initialRepositoryPath} show={showRemembered} />
      <RepositorySelectionProvider navigation={navigation} navigate={navigate}>
        <PanelSessions
          navigation={navigation}
          visible={
            navigation.settingsSection === undefined &&
            repositorySettingsId === undefined
          }
        >
          <AddressBar navigation={navigation} navigate={navigate} />
          <ApplicationLayout
            sidebar={
              <RepositoryScopeProvider scope={undefined}>
                <ProjectsSidebar
                  closeRepository={({ id }) => closeRepository(id)}
                  moveRepository={({ id }, target) =>
                    navigate({
                      type: "move-repository",
                      repositoryId: id,
                      targetId: target.id,
                    })
                  }
                  navigation={{ ...navigation, repositorySettingsId }}
                  openProject={() => navigate({ type: "show-open-project" })}
                  openSettings={() =>
                    navigate({ type: "show-settings", section: "general" })
                  }
                  openRepositorySettings={({ id }) =>
                    showRepositorySettings(id)
                  }
                  selectRepository={openRepository}
                  updates={(openingProject) => (
                    <UpdateButton
                      desktopUpdates={desktopUpdates}
                      openingProject={openingProject}
                      productVersion={productVersion}
                    />
                  )}
                />
              </RepositoryScopeProvider>
            }
            repositorySettings={
              repositorySettingsId === undefined ? undefined : (
                <RepositorySettingsView
                  repositoryId={repositorySettingsId}
                  onClose={() => showRepositorySettings(undefined)}
                  reveal={
                    repositoryFilesystem === undefined
                      ? undefined
                      : (path) => repositoryFilesystem.revealRepository(path)
                  }
                  onRemoved={() => closeRepository(repositorySettingsId)}
                />
              )
            }
            settings={
              navigation.settingsSection === undefined ? undefined : (
                <SettingsScreen
                  close={() =>
                    navigate({
                      type: "show-settings",
                      section:
                        navigation.settingsSection &&
                        settingsParents[navigation.settingsSection],
                    })
                  }
                >
                  {(close) => (
                    <SettingsPanel
                      closeSettings={close}
                      section={navigation.settingsSection ?? "general"}
                      selectSection={(section) =>
                        navigate({ type: "show-settings", section })
                      }
                      desktopUpdates={desktopUpdates}
                      productVersion={productVersion}
                    />
                  )}
                </SettingsScreen>
              )
            }
          >
            {navigation.workspaceView === "open-project" ? (
              <ClosableScreen
                close={
                  selectedRepository === undefined
                    ? undefined
                    : () => showRepository(selectedRepository)
                }
                key={navigation.openProjectRequest}
              >
                {() => (
                  <OpenProjectScreen
                    onOpenRepository={openRepository}
                    onRepositoryRemembered={showRemembered}
                    onOpenSettings={showRepositorySettings}
                  />
                )}
              </ClosableScreen>
            ) : (
              <RepositoryWorkspace
                onRemoved={closeRepository}
                repositoryName={
                  navigation.openRepositories.find(
                    ({ id }) => id === navigation.selectedRepositoryId,
                  )?.label ?? "Project"
                }
              />
            )}
          </ApplicationLayout>
        </PanelSessions>
      </RepositorySelectionProvider>
    </NotificationsProvider>
  );
}

function InitialRepository({
  path,
  show,
}: {
  readonly path: string | undefined;
  readonly show: (repository: RememberedRepository) => void;
}) {
  const toast = useErrorToast();
  const opened = useRef(false);
  const remember = useCommand(RepositoryCatalogApi.remember, {
    answers: catalogWith,
  });
  const open = useEffectEvent(async (path: string) => {
    const result = await remember.run({ path });
    if (result._tag === "Ok") show(result.value);
    else {
      const problem = repositorySelectionError(result);
      if (problem) toast.show("openRepository", problem);
      else toast.failure("openRepository", result);
    }
  });
  useEffect(() => {
    if (path === undefined || opened.current) return;
    opened.current = true;
    void open(path);
  }, [path]);
  return null;
}

function useRepositoryOpening(navigate: Navigate) {
  const { status } = useEnvironment();
  const { run: recordOpened } = useCommand(RepositoryCatalogApi.recordOpened, {
    answers: catalogWith,
    rereads: false,
  });
  const available = status.availability === "available";
  const showRepository = (
    repository: OpenedRepository,
    worktreePath?: string,
  ) => {
    if (worktreePath !== undefined)
      navigate({
        type: "switch-worktree",
        repositoryId: repository.id,
        worktreePath,
      });
    navigate({ type: "open-repository", repository });
  };
  const showRemembered = (repository: RememberedRepository) =>
    showRepository(repository, repository.worktreePath ?? repository.path);
  const openRepository = (
    repository: OpenedRepository,
    worktreePath?: string,
  ) => {
    showRepository(repository, worktreePath);
    if (available) void recordOpened({ repositoryId: repository.id });
  };
  return { openRepository, showRemembered, showRepository };
}

function PanelSessions({
  navigation,
  visible,
  children,
}: {
  readonly navigation: Navigation;
  readonly visible: boolean;
  readonly children: ReactNode;
}) {
  const { environmentId, connected, writable } = useEnvironment();
  const environment = { environmentId, connected, writable, visible };
  const repositoryIds = navigation.openRepositories.map(({ id }) => id);
  return (
    <WorkspacePanelSessions
      environment={environment}
      repositoryIds={repositoryIds}
    >
      {children}
    </WorkspacePanelSessions>
  );
}

function useRetainedEnvironmentId(state: LocalEnvironmentSessionState) {
  const connected =
    state._tag === "Connected" ? state.environmentId : undefined;
  const [lastConnected, setLastConnected] = useState(connected);
  if (connected !== undefined && connected !== lastConnected)
    setLastConnected(connected);
  const retained = connected ?? lastConnected;
  return state._tag === "Reconnecting"
    ? (state.environmentId ?? retained)
    : retained;
}

import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { z } from "zod";
import {
  RepositoryId,
  RepositoryPath,
} from "#contracts/git/git-values.contract.ts";
import type { Navigate, Navigation } from "#web/app/shell/use-navigation.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import {
  activeHead,
  headLabel,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { useRepositoryCatalog } from "#web/features/repository-catalog/use-repository-catalog.ts";
import type { SettingsSectionId } from "#web/features/settings/settings-section-id.ts";
import { useWorktreePanel } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";
import { screenOf } from "#web/features/workspace-panel/workspace-panel-state.ts";
import { showScreen } from "#web/features/workspace-panel/workspace-panel-store.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

const Address = z.object({
  repositoryId: RepositoryId.optional().catch(undefined),
  worktreePath: RepositoryPath.optional().catch(undefined),
  screen: z.enum(["changes", "commits"]).optional().catch(undefined),
  settingsSection: z.custom<SettingsSectionId>().optional(),
  repositorySettingsId: RepositoryId.optional().catch(undefined),
});
type Address = z.infer<typeof Address>;

export function AddressBar({
  navigation,
  navigate,
}: {
  readonly navigation: Navigation;
  readonly navigate: Navigate;
}) {
  const { environmentId } = useEnvironment();
  const { loaded } = useRepositoryCatalog();
  const scope = useRepositoryScope();
  const panel = useWorktreePanel(scope);
  const newUi = useNewUi();
  const screen = newUi && panel ? screenOf(panel.state) : undefined;
  const settling = newUi && scope !== undefined && panel === undefined;
  const project = shownProject(navigation);
  useProjectTitle(project?.label);

  const written = useRef<string>(undefined);
  const visiting = useRef<Address>(undefined);
  const visit = useEffectEvent((address: Address) => {
    visiting.current = address;
    written.current = JSON.stringify(address);
    navigate({ type: "visit", place: address });
  });
  useLayoutEffect(() => {
    if (environmentId === undefined) return;
    const bookmarked = readAddress(undefined);
    if (bookmarked.repositoryId !== undefined) visit(bookmarked);
    const onPopState = (event: PopStateEvent) =>
      visit(readAddress(event.state));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [environmentId]);

  useEffect(() => {
    if (environmentId === undefined || !loaded || settling) return;
    const visited = visiting.current;
    if (panel && visited?.screen && visited.screen !== screen) {
      visiting.current = { ...visited, screen: undefined };
      showScreen(panel, visited.screen);
      return;
    }
    visiting.current = undefined;
    const worktreePath = project && navigation.worktreePaths[project.id];
    const address = Address.parse({
      repositoryId: project?.id,
      worktreePath: worktreePath === project?.path ? undefined : worktreePath,
      screen,
      settingsSection: navigation.settingsSection,
      repositorySettingsId: navigation.repositorySettingsId,
    });
    const next = JSON.stringify(address);
    if (next === written.current) return;
    if (visited === undefined && written.current !== undefined)
      window.history.pushState(address, "", addressUrl(address));
    else window.history.replaceState(address, "", addressUrl(address));
    written.current = next;
  });
  return null;
}

function shownProject({
  openRepositories,
  selectedRepositoryId,
  workspaceView,
}: Navigation) {
  return workspaceView === "repository"
    ? openRepositories.find(({ id }) => id === selectedRepositoryId)
    : undefined;
}

function useProjectTitle(project: string | undefined) {
  const { refs } = useScopedRepositoryRefs();
  const worktreePath = useRepositoryScope()?.worktreePath ?? "";
  const head = refs === undefined ? undefined : activeHead(refs, worktreePath);
  const title =
    project === undefined
      ? "Rebase"
      : head === undefined
        ? project
        : `${project}, ${headLabel(head)}`;
  useEffect(() => {
    document.title = title;
  }, [title]);
}

function readAddress(state: unknown): Address {
  const saved = Address.safeParse(state);
  if (saved.success) return saved.data;
  const search = new URLSearchParams(window.location.search);
  return Address.parse({
    repositoryId: search.get("project") ?? undefined,
    worktreePath: search.get("worktree") ?? undefined,
    screen: search.get("screen") ?? undefined,
  });
}

function addressUrl({ repositoryId, worktreePath, screen }: Address) {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = new URLSearchParams(
    Object.entries({
      project: repositoryId,
      worktree: worktreePath,
      screen,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  ).toString();
  return url;
}

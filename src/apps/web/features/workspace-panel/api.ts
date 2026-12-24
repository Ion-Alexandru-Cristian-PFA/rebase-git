import { createContext, useContext } from "react";
import { usesNewUi } from "#web/features/new-ui/new-ui.tsx";
import type { createSessionCollection } from "#web/features/workspace-panel/panel-view-sessions.ts";
import type { WorkspacePanelOpenAction } from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import type { WorkspacePanelAction } from "#web/features/workspace-panel/workspace-panel-model.ts";
import type {
  WorkspacePanelEnvironment,
  WorkspacePanelScope,
} from "#web/features/workspace-panel/workspace-panel-session.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export const SessionsContext = createContext<
  ReturnType<typeof createSessionCollection> | undefined
>(undefined);

export const PanelFeatureContext = createContext<
  | {
      readonly scope: WorkspacePanelScope;
      readonly environment: WorkspacePanelEnvironment | undefined;
      readonly active: boolean;
      readonly input: unknown;
      readonly expanded: boolean;
      readonly expand: (expanded: boolean) => void;
      readonly dispatch: (action: WorkspacePanelAction) => void;
    }
  | undefined
>(undefined);

export function usePanelFeature() {
  return useContext(PanelFeatureContext);
}

export function useOpenWorktreePanel(repository: {
  readonly id: string;
  readonly logicalRepositoryId?: string;
}) {
  const { environmentId } = useEnvironment();
  const collection = useContext(SessionsContext);
  return (worktreePath: string, action: WorkspacePanelOpenAction) => {
    if (!collection || !environmentId) return;
    collection.open(
      {
        environmentId,
        repositoryId: repository.id,
        logicalRepositoryId: repository.logicalRepositoryId ?? repository.id,
        worktreePath,
      },
      action,
    );
  };
}

export function useSwitchWorktree() {
  const { environmentId } = useEnvironment();
  const collection = useContext(SessionsContext);
  const scope = useRepositoryScope();
  return (nextWorktreePath: string) => {
    if (scope === undefined) return;
    const { repositoryId, logicalRepositoryId, worktreePath } = scope;
    if (collection && environmentId && usesNewUi())
      collection.keepScreen(
        { environmentId, repositoryId, logicalRepositoryId, worktreePath },
        nextWorktreePath,
      );
    scope.switchWorktree(nextWorktreePath);
  };
}

export function useShowPanel() {
  const scope = useRepositoryScope();
  const open = useOpenWorktreePanel({
    id: scope?.repositoryId ?? "",
    ...(scope === undefined
      ? {}
      : { logicalRepositoryId: scope.logicalRepositoryId }),
  });
  return (
    action: WorkspacePanelOpenAction,
    worktreePath = scope?.worktreePath,
  ) => {
    if (scope === undefined || worktreePath === undefined) return;
    open(worktreePath, action);
    scope.switchWorktree(worktreePath);
  };
}

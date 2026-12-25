import { type ReactNode, useState } from "react";
import {
  WorkspacePanelTabs,
  type WorkspacePanelTabsProps,
} from "#web/features/workspace-panel/components/workspace-panel-tabs.tsx";
import {
  useWorkspacePanel,
  WorkspacePanelProvider,
} from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import type { WorkspacePanelScope } from "#web/features/workspace-panel/workspace-panel-session.ts";
import {
  PanelSessionTarget,
  WorkspacePanelSessions,
} from "#web/features/workspace-panel/workspace-panel-sessions.tsx";

export function workspacePanelScope(
  scope: Partial<WorkspacePanelScope> = {},
): WorkspacePanelScope {
  const repositoryId = scope.repositoryId ?? crypto.randomUUID();
  return {
    environmentId: "environment",
    repositoryId,
    logicalRepositoryId: repositoryId,
    worktreePath: "/repo",
    ...scope,
  };
}

export function saveWorkspacePanel(scope: WorkspacePanelScope, saved: object) {
  localStorage.setItem(workspacePanelStorageKey(scope), JSON.stringify(saved));
}

export function savedWorkspacePanel(scope: WorkspacePanelScope): unknown {
  return JSON.parse(
    localStorage.getItem(workspacePanelStorageKey(scope)) ?? "null",
  );
}

export function TestWorkspacePanel({
  scope,
  children,
}: {
  readonly scope?: WorkspacePanelScope;
  readonly children: ReactNode;
}) {
  const [fallback] = useState(workspacePanelScope);
  return (
    <WorkspacePanelSessions>
      <WorkspacePanelProvider scope={scope ?? fallback}>
        {children}
      </WorkspacePanelProvider>
    </WorkspacePanelSessions>
  );
}

export function TestPanel(props: Omit<WorkspacePanelTabsProps, "shown">) {
  const { session, state } = useWorkspacePanel();
  if (!state.open || state.active === null) return null;
  return (
    <aside aria-label="Details" className="h-full min-h-0 min-w-0 flex-1">
      {state.active === "changes" ? (
        <PanelSessionTarget session={session} tab="changes">
          {props.contents?.changes}
        </PanelSessionTarget>
      ) : (
        <WorkspacePanelTabs {...props} shown={state.active} />
      )}
    </aside>
  );
}

export function TestPanelControls() {
  const { dispatch, state } = useWorkspacePanel();
  return (
    <>
      <button
        type="button"
        onClick={() => dispatch({ type: "visibility", open: !state.open })}
      >
        {state.open ? "Hide details" : "Show details"}
      </button>
      <button
        type="button"
        onClick={() => dispatch({ type: "open", kind: "changes" })}
      >
        Open changes
      </button>
    </>
  );
}

function workspacePanelStorageKey(scope: WorkspacePanelScope) {
  return `rebase:workspace-panel:v1:${JSON.stringify([
    scope.environmentId,
    scope.repositoryId,
    scope.logicalRepositoryId,
    scope.worktreePath,
  ])}`;
}

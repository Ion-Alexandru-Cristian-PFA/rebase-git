import { IconDots, IconPlus } from "@tabler/icons-react";
import { useRef } from "react";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import {
  type WorkspacePanelKind,
  type WorkspacePanelOpenAction,
  workspacePanelDefinitions,
} from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import type { WorkspacePanelTab } from "#web/features/workspace-panel/workspace-panel-model.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import type { ShownFile } from "#web/features/workspace-panel/workspace-panel-session.ts";
import { useStore } from "#web/platform/store/use-store.ts";

type LaunchAction = Pick<Action, "enabled" | "run"> &
  Partial<Pick<Action, "label" | "detail" | "reason" | "keys">>;

export type PanelLaunch = () => Partial<
  Record<WorkspacePanelKind, LaunchAction>
>;

export interface CommitMenu {
  readonly open: () => void;
  readonly actions: () => readonly Action[];
}

const order: readonly WorkspacePanelKind[] = [
  "changes",
  "commit",
  "compare",
  "history",
  "blame",
  "files",
  "reflog",
];

export function WorkspacePanelLauncher({
  active,
  commitMenu,
  launch,
}: {
  readonly active: WorkspacePanelTab | null;
  readonly commitMenu: CommitMenu | undefined;
  readonly launch: PanelLaunch | undefined;
}) {
  const { session, launcherOpen, setLauncherOpen, launcherRef, dispatch } =
    useWorkspacePanel();
  const openedTab = useRef(false);
  const newUi = useNewUi();
  const file = useStore(session, ({ files }) =>
    active === null ? undefined : files[active],
  );
  const open = (action: WorkspacePanelOpenAction): LaunchAction => ({
    enabled: true,
    run: () => dispatch(action),
  });
  const actions = (): readonly Action[] => {
    const launched: ReturnType<PanelLaunch> = {
      ...(newUi
        ? {}
        : {
            changes: {
              ...open({ type: "open", kind: "changes" }),
              keys: shortcutKeys("changes"),
            },
          }),
      ...launch?.(),
      ...fileActions(file, open),
      files: {
        ...open({ type: "open", kind: "files" }),
        label: "Browse worktree files",
      },
      reflog: open({ type: "open", kind: "reflog" }),
    };
    const panels = order.flatMap((kind) => {
      const { icon: Icon, label } = workspacePanelDefinitions[kind];
      const action = launched[kind];
      return action === undefined ||
        (kind === "commit" && active === kind) ||
        (commitMenu !== undefined && (kind === "compare" || kind === "reflog"))
        ? []
        : [
            {
              id: kind,
              label,
              ...(commitMenu === undefined
                ? {
                    icon: (
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                    ),
                  }
                : {}),
              ...action,
            },
          ];
    });
    return [
      ...(commitMenu?.actions() ?? []),
      ...panels.map((action) => ({ ...action, group: "leave" as const })),
    ];
  };
  return (
    <DropdownMenu
      open={launcherOpen}
      onOpenChange={(next) => {
        if (next) commitMenu?.open();
        setLauncherOpen(next);
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            ref={launcherRef}
            aria-label={commitMenu ? "Commit actions" : "Open tab"}
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
          />
        }
      >
        {commitMenu ? (
          <IconDots aria-hidden="true" className="size-3.5" />
        ) : (
          <IconPlus aria-hidden="true" className="size-3.5" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-max min-w-50 max-w-md"
        finalFocus={() => {
          if (!openedTab.current) return launcherRef.current;
          openedTab.current = false;
          return (
            launcherRef.current
              ?.closest("[data-workspace-panel-tabs]")
              ?.querySelector<HTMLElement>('[aria-selected="true"]') ??
            launcherRef.current
          );
        }}
      >
        <ActionMenuItems
          actions={actions}
          onRun={({ id }) => {
            openedTab.current = order.some((kind) => kind === id);
            setLauncherOpen(false);
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function fileActions(
  file: ShownFile | undefined,
  open: (action: WorkspacePanelOpenAction) => LaunchAction,
): ReturnType<PanelLaunch> {
  if (file === undefined) {
    const none = {
      enabled: false,
      reason: "Select a file",
      run: () => undefined,
    };
    return { history: none, blame: none };
  }
  const { path, revision } = file;
  const detail = (
    <span className="block max-w-48 truncate">
      {path.slice(path.lastIndexOf("/") + 1)}
    </span>
  );
  return {
    history: {
      ...open({
        type: "open",
        kind: "history",
        input: {
          _tag: "FileHistory",
          path,
          ...(revision === null ? {} : { from: revision }),
        },
      }),
      detail,
    },
    blame: {
      ...open({
        type: "open",
        kind: "blame",
        input: { _tag: "Blame", path, revision },
      }),
      detail,
      ...(file.deleted ? { enabled: false, reason: "Deleted file" } : {}),
    },
  };
}

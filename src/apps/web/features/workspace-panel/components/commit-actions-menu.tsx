import { IconDots } from "@tabler/icons-react";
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
import {
  type WorkspacePanelOpenAction,
  workspacePanelDefinitions,
} from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import type { ShownFile } from "#web/features/workspace-panel/workspace-panel-session.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export interface CommitMenu {
  readonly open: () => void;
  readonly actions: () => readonly Action[];
}

const opensTab: ReadonlySet<string> = new Set([
  "compare",
  "history",
  "blame",
  "files",
]);

export function CommitActionsMenu({ menu }: { readonly menu: CommitMenu }) {
  const { session, menuOpen, setMenuOpen, menuRef, dispatch } =
    useWorkspacePanel();
  const openedTab = useRef(false);
  const file = useStore(session, ({ files }) => files.commit);
  const actions = (): readonly Action[] => [
    ...menu.actions(),
    ...fileActions(file, dispatch),
    {
      id: "files",
      label: "Browse worktree files",
      group: "leave",
      enabled: true,
      run: () => dispatch({ type: "open", kind: "files" }),
    },
  ];
  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(next) => {
        if (next) menu.open();
        setMenuOpen(next);
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            ref={menuRef}
            aria-label="Commit actions"
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
          />
        }
      >
        <IconDots aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-max min-w-50 max-w-md"
        finalFocus={() => {
          if (!openedTab.current) return menuRef.current;
          openedTab.current = false;
          return (
            menuRef.current
              ?.closest("[data-workspace-panel-tabs]")
              ?.querySelector<HTMLElement>('[aria-selected="true"]') ??
            menuRef.current
          );
        }}
      >
        <ActionMenuItems
          actions={actions}
          onRun={({ id }) => {
            openedTab.current = opensTab.has(id);
            setMenuOpen(false);
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function fileActions(
  file: ShownFile | undefined,
  open: (action: WorkspacePanelOpenAction) => void,
): readonly Action[] {
  const history = {
    id: "history",
    label: workspacePanelDefinitions.history.label,
    group: "leave",
  } as const;
  const blame = {
    id: "blame",
    label: workspacePanelDefinitions.blame.label,
    group: "leave",
  } as const;
  if (file === undefined) {
    const none = {
      enabled: false,
      reason: "Select a file",
      run: () => undefined,
    };
    return [
      { ...history, ...none },
      { ...blame, ...none },
    ];
  }
  const { path, revision } = file;
  const detail = (
    <span className="block max-w-48 truncate">
      {path.slice(path.lastIndexOf("/") + 1)}
    </span>
  );
  return [
    {
      ...history,
      enabled: true,
      detail,
      run: () =>
        open({
          type: "open",
          kind: "history",
          input: {
            _tag: "FileHistory",
            path,
            ...(revision === null ? {} : { from: revision }),
          },
        }),
    },
    {
      ...blame,
      enabled: !file.deleted,
      ...(file.deleted ? { reason: "Deleted file" } : {}),
      detail,
      run: () =>
        open({
          type: "open",
          kind: "blame",
          input: { _tag: "Blame", path, revision },
        }),
    },
  ];
}

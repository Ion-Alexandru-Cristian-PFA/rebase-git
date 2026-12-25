import { IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { writeClipboardText } from "#web/features/clipboard/write-clipboard-text.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { ProjectOperations } from "#web/features/operation-recovery/project-operations.tsx";
import type { OpenRepository } from "#web/features/project-navigation/projects-sidebar.tsx";
import {
  RepositoryBadge,
  RepositoryLabel,
} from "#web/features/repository-catalog/repository-badge.tsx";
import { RepositorySettingsButton } from "#web/features/repository-settings/repository-settings-button.tsx";
import { useRefocus } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

export interface ProjectActions {
  readonly select: (project: OpenRepository, worktreePath?: string) => void;
  readonly openSettings: (project: OpenRepository) => void;
  readonly move: (project: OpenRepository, target: OpenRepository) => void;
  readonly close: (project: OpenRepository) => void;
}

export interface ProjectListProps {
  readonly actions: ProjectActions;
  readonly currentId: string | undefined;
  readonly disabled: boolean;
  readonly focusWhenEmpty: () => void;
  readonly initials: ReadonlyMap<string, string>;
  readonly projects: readonly OpenRepository[];
}

export function ProjectList({
  actions,
  collapsed = false,
  currentId,
  disabled,
  focusWhenEmpty,
  initials,
  projects,
}: ProjectListProps & { readonly collapsed?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const [dragging, setDragging] = useState<number>();
  const [over, setOver] = useState<number>();
  const listedCurrentId = projects.find(({ id }) => id === currentId)?.id;
  useEffect(() => {
    if (listedCurrentId !== undefined)
      list.current
        ?.querySelector("[aria-current=page]")
        ?.scrollIntoView({ block: "nearest" });
  }, [listedCurrentId]);
  useRefocus(projects, (previous) => {
    const closed = previous.findIndex(
      ({ id }) => !projects.some((project) => project.id === id),
    );
    if (closed < 0) return;
    const rows = list.current?.children;
    const next = rows?.[closed] ?? rows?.[closed - 1];
    if (next === undefined) focusWhenEmpty();
    else next.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  });
  const stopDragging = () => {
    setDragging(undefined);
    setOver(undefined);
  };
  const drop = () => {
    const project = dragging === undefined ? undefined : projects[dragging];
    const target = over === undefined ? undefined : projects[over];
    if (project !== undefined && target !== undefined)
      actions.move(project, target);
  };
  return (
    <ul
      aria-label="Open projects"
      className={collapsed ? "flex flex-col items-center gap-1.5" : undefined}
      ref={list}
    >
      {projects.map((project, index) => (
        <ProjectItem
          key={project.id}
          actions={actions}
          collapsed={collapsed}
          current={project.id === currentId}
          disabled={disabled}
          drag={{
            onDragStart: () => setDragging(index),
            onDragEnter: () => setOver(index),
            onDragOver: (event) => {
              if (dragging !== undefined) event.preventDefault();
            },
            onDrop: drop,
            onDragEnd: stopDragging,
          }}
          drop={
            dragging === undefined || over !== index || over === dragging
              ? undefined
              : over < dragging
                ? "above"
                : "below"
          }
          initials={initials.get(project.label)}
          next={projects[index + 1]}
          previous={projects[index - 1]}
          project={project}
        />
      ))}
    </ul>
  );
}

type DragHandlers = Pick<
  React.ComponentProps<"li">,
  "onDragStart" | "onDragEnter" | "onDragOver" | "onDrop" | "onDragEnd"
>;

function ProjectItem({
  actions,
  collapsed,
  current,
  disabled,
  drag,
  drop,
  initials,
  next,
  previous,
  project,
}: {
  readonly actions: ProjectActions;
  readonly collapsed: boolean;
  readonly current: boolean;
  readonly disabled: boolean;
  readonly drag: DragHandlers;
  readonly drop: "above" | "below" | undefined;
  readonly initials: string | undefined;
  readonly next: OpenRepository | undefined;
  readonly previous: OpenRepository | undefined;
  readonly project: OpenRepository;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const errorToast = useErrorToast();
  const { label } = project;
  const move = (
    id: string,
    label: string,
    target: OpenRepository | undefined,
  ): Action => ({
    id,
    label,
    group: "edit",
    enabled: target !== undefined,
    run: () => {
      if (target !== undefined) actions.move(project, target);
    },
  });
  const menu: readonly Action[] = [
    {
      id: "settings",
      label: "Settings",
      enabled: true,
      run: () => actions.openSettings(project),
    },
    {
      id: "copyPath",
      label: "Copy path",
      enabled: true,
      run: () =>
        void writeClipboardText(project.path).catch(() =>
          errorToast.show("copyPath"),
        ),
    },
    move("up", "Move up", previous),
    move("down", "Move down", next),
    {
      id: "close",
      label: "Close",
      group: "leave",
      enabled: true,
      run: () => actions.close(project),
    },
  ];
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <li
            {...drag}
            className={cn(
              "relative after:pointer-events-none after:absolute after:inset-x-0 after:h-0.5 data-drop:after:bg-primary data-[drop=above]:after:-top-px data-[drop=below]:after:-bottom-px",
              collapsed
                ? "grid size-10 shrink-0 place-items-center"
                : "group flex h-11 w-full min-w-0 items-center rounded-control pr-1.5 pl-2.5 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              !collapsed &&
                current &&
                "bg-sidebar-accent text-sidebar-accent-foreground",
            )}
            data-drop={drop}
            draggable
          />
        }
      >
        <button
          aria-current={current ? "page" : undefined}
          aria-label={collapsed ? label : `Open ${label}`}
          className={cn(
            "rounded-control outline-none focus-ring disabled:pointer-events-none disabled:opacity-40",
            collapsed
              ? "scroll-my-3 hover:brightness-95 dark:hover:brightness-125"
              : "grid h-full min-w-0 flex-1 grid-cols-[1.875rem_minmax(0,1fr)] items-center gap-2.5 text-left text-body",
            collapsed &&
              current &&
              "ring-[1.5px] ring-sidebar-accent-foreground/55 ring-offset-1 ring-offset-sidebar",
          )}
          disabled={disabled}
          onClick={() => actions.select(project)}
          onKeyDown={(event) => {
            if (!isContextMenuKey(event)) return;
            event.preventDefault();
            openContextMenuAt(event.currentTarget);
          }}
          ref={button}
          type="button"
        >
          <RepositoryBadge
            className={
              collapsed
                ? "size-9 rounded-control text-body"
                : "size-7.5 rounded-control text-meta"
            }
            color={project.color}
            initials={initials}
            name={label}
          />
          {collapsed ? null : <RepositoryLabel label={label} />}
        </button>
        <ProjectOperations
          collapsed={collapsed}
          onOpen={(path) => actions.select(project, path)}
          repository={{ ...project, name: label }}
        />
        {collapsed ? null : (
          <span className="absolute right-1.5 flex opacity-0 group-hover:static group-hover:opacity-100 group-has-focus-visible:static group-has-focus-visible:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:opacity-100">
            <RepositorySettingsButton
              name={label}
              onOpen={() => actions.openSettings(project)}
            />
            <button
              aria-label={`Close ${label}`}
              className="grid size-7.5 place-items-center rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent-foreground/10 hover:text-sidebar-accent-foreground focus-ring"
              onClick={(event) => {
                if (event.detail < 2) actions.close(project);
              }}
              type="button"
            >
              <IconX aria-hidden="true" className="size-4" />
            </button>
          </span>
        )}
      </ContextMenuTrigger>
      <ContextMenuContent finalFocus={button}>
        {collapsed ? (
          <p className="max-w-64 truncate px-2 py-1.5 text-meta font-medium text-muted-foreground">
            {label}
          </p>
        ) : null}
        <ActionMenuItems actions={menu} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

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
  distinctInitials,
  RepositoryBadge,
} from "#web/features/repository-catalog/repository-badge.tsx";
import { focusWasLost, useRefocus } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

export interface ProjectActions {
  readonly select: (project: OpenRepository, worktreePath?: string) => void;
  readonly openSettings: (project: OpenRepository) => void;
  readonly move: (project: OpenRepository, target: OpenRepository) => void;
  readonly close: (project: OpenRepository) => void;
}

export function ProjectList({
  actions,
  currentId,
  disabled,
  focusWhenEmpty,
  projects,
  settingsId,
}: {
  readonly actions: ProjectActions;
  readonly currentId: string | undefined;
  readonly disabled: boolean;
  readonly focusWhenEmpty: () => void;
  readonly projects: readonly OpenRepository[];
  readonly settingsId: string | undefined;
}) {
  const initials = distinctInitials(projects.map(({ label }) => label));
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
  useRefocus(settingsId, (closed) => {
    const index = projects.findIndex(({ id }) => id === closed);
    list.current?.children[index]?.querySelector("button")?.focus();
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
      className="flex flex-col items-center gap-1.5"
      ref={list}
    >
      {projects.map((project, index) => (
        <ProjectItem
          key={project.id}
          actions={actions}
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
            className="relative grid size-10 shrink-0 place-items-center after:pointer-events-none after:absolute after:inset-x-0 after:h-0.5 data-drop:after:bg-primary data-[drop=above]:after:-top-px data-[drop=below]:after:-bottom-px"
            data-drop={drop}
            draggable
          />
        }
      >
        <button
          aria-current={current ? "page" : undefined}
          aria-label={label}
          className={cn(
            "scroll-my-3 rounded-control outline-none focus-ring hover:brightness-95 disabled:pointer-events-none disabled:opacity-40 dark:hover:brightness-125",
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
            className="size-9 rounded-control text-body"
            color={project.color}
            initials={initials}
            name={label}
          />
        </button>
        <ProjectOperations
          badge
          onOpen={(path) => actions.select(project, path)}
          repository={{ ...project, name: label }}
        />
      </ContextMenuTrigger>
      <ContextMenuContent
        finalFocus={() => (focusWasLost() ? button.current : false)}
      >
        <p className="max-w-64 truncate px-2 py-1.5 text-meta font-medium text-muted-foreground">
          {label}
        </p>
        <ActionMenuItems actions={menu} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

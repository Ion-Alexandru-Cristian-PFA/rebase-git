import type { RepositoryStash } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import { MiddleCutName } from "#web/components/ui/middle-cut-name.tsx";
import { asideRow } from "#web/features/branches-sidebar/branches-sidebar-rows.tsx";
import { ageLabel, useNow } from "#web/lib/age-label.ts";

export function StashRow({
  stash,
  actions,
  active,
  aside,
  elementId,
  position,
  setSize,
  onActivate,
  onOpen,
}: {
  readonly stash: RepositoryStash;
  readonly actions: readonly Action[];
  readonly active: boolean;
  readonly aside: boolean;
  readonly elementId: string;
  readonly position: number;
  readonly setSize: number;
  readonly onActivate: () => void;
  readonly onOpen: () => void;
}) {
  const now = useNow();
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            className={`relative flex h-7 w-full cursor-default items-center rounded-control text-body text-sidebar-foreground outline-none select-none hover:text-sidebar-accent-foreground ${active && !aside ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/75"} ${active && aside ? asideRow : ""}`}
          >
            <button
              aria-label={stashLabel(stash)}
              aria-level={2}
              aria-posinset={position}
              aria-selected={active && !aside}
              aria-setsize={setSize}
              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-control pr-2 pl-[1.6rem] text-left outline-none"
              id={elementId}
              onClick={() => {
                onActivate();
                onOpen();
              }}
              onContextMenu={onActivate}
              role="treeitem"
              tabIndex={-1}
              type="button"
            >
              <MiddleCutName
                className={stash.named ? undefined : "text-muted-foreground"}
                name={stash.name}
              />
              {stash.auto ? (
                <span className="shrink-0 rounded-control bg-muted px-1 text-badge text-muted-foreground">
                  auto
                </span>
              ) : null}
              <span className="ml-auto shrink-0 text-meta text-muted-foreground">
                {ageLabel(stash.recordedAt, now)}
              </span>
            </button>
          </div>
        }
      />
      <ContextMenuContent className="w-max min-w-56 max-w-md">
        <ActionMenuItems actions={actions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function stashLabel(stash: RepositoryStash) {
  return [
    stash.name,
    ...(stash.auto ? ["saved when switching"] : []),
    ...(stash.branch === null ? [] : [`on ${stash.branch}`]),
  ].join(", ");
}

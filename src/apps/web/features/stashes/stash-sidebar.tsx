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
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import type { StashCommands } from "#web/features/stashes/stashes.ts";
import { ageLabel, useNow } from "#web/lib/age-label.ts";

export function StashRow({
  stash,
  actions,
  active,
  elementId,
  position,
  setSize,
  onActivate,
  onOpen,
}: {
  readonly stash: RepositoryStash;
  readonly actions: readonly Action[];
  readonly active: boolean;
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
            className={`flex h-8 w-full cursor-default items-center rounded-control text-body text-sidebar-foreground outline-none select-none hover:bg-sidebar-accent/75 hover:text-sidebar-accent-foreground ${active ? "bg-sidebar-accent" : ""}`}
          >
            <button
              aria-label={stashLabel(stash)}
              aria-level={2}
              aria-posinset={position}
              aria-selected={active}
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

export function StashDropConfirmation({
  commands,
}: {
  readonly commands: StashCommands;
}) {
  const { stash, busy, confirm, cancel } = commands.dropping;
  if (stash === undefined) return null;
  return (
    <ConfirmNotice
      notice="dropStash"
      action="Drop"
      busy={busy ? "Dropping" : undefined}
      onCancel={cancel}
      onConfirm={confirm}
      title={`Drop ${stash.name}?`}
    >
      Its saved changes will be deleted.
    </ConfirmNotice>
  );
}

function stashLabel(stash: RepositoryStash) {
  return [
    stash.name,
    ...(stash.auto ? ["saved by checkout"] : []),
    ...(stash.branch === null ? [] : [`on ${stash.branch}`]),
  ].join(", ");
}

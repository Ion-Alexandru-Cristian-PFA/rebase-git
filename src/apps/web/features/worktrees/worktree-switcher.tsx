import { IconFolder, IconSelector } from "@tabler/icons-react";
import { useRef, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#web/components/ui/popover.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import type { StartPoint } from "#web/features/refs/ref-kinds.ts";
import { isUnborn } from "#web/features/refs/repository-refs.ts";
import {
  type WorktreeDraft,
  worktreeDrafts,
} from "#web/features/worktrees/worktree-draft.ts";
import { WorktreeForm } from "#web/features/worktrees/worktree-form.tsx";
import { WorktreeList } from "#web/features/worktrees/worktree-list.tsx";
import {
  useWorktrees,
  type WorktreeRow,
  type Worktrees,
} from "#web/features/worktrees/worktrees.ts";
import { useRefocus } from "#web/lib/focus.ts";
import { useListener } from "#web/lib/listener-bus.ts";

export function WorktreeSwitcher() {
  const newUi = useNewUi();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<WorktreeDraft>();
  const [hovered, setHovered] = useState(false);
  const worktrees = useWorktrees(open || hovered);
  useListener(worktreeDrafts, (next) => {
    setDraft(next);
    setOpen(true);
  });
  const close = () => {
    setOpen(false);
    setDraft(undefined);
  };
  const triggerRef = useRef<HTMLButtonElement>(null);
  useRefocus(worktrees.confirmation.row, () => triggerRef.current?.focus());
  const active = worktrees.rows.find((row) => row.active);
  if (worktrees.refs === undefined || active === undefined) return null;
  const named = !active.worktree.main || (newUi && worktrees.rows.length > 1);
  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next, details) => {
          if (!next && insideMenu(details.event)) return details.cancel();
          if (next) setOpen(true);
          else close();
        }}
      >
        <PopoverTrigger
          aria-label={`Worktree ${active.name}`}
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          ref={triggerRef}
          className="flex h-7 min-w-0 items-center gap-1.5 rounded-control px-1.5 text-body text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 aria-expanded:bg-muted aria-expanded:text-foreground"
        >
          {named ? (
            <>
              {newUi ? null : <span aria-hidden="true">/</span>}
              <IconFolder aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="max-w-48 truncate text-foreground">
                {active.name}
              </span>
            </>
          ) : null}
          {newUi && !named ? (
            <IconFolder aria-hidden="true" className="size-4 shrink-0" />
          ) : (
            <IconSelector aria-hidden="true" className="size-3.5 shrink-0" />
          )}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label="Worktrees"
          className="w-[22rem] p-1"
        >
          {draft === undefined ? (
            <WorktreeList
              worktrees={worktrees}
              onClose={close}
              onCreate={() => setDraft({ name: "", start: undefined })}
            />
          ) : (
            <WorktreeForm
              worktrees={worktrees}
              draft={draft}
              fallback={activeStart(active)}
              onCancel={() => setDraft(undefined)}
              onDone={close}
            />
          )}
        </PopoverContent>
      </Popover>
      <RemoveConfirmation confirmation={worktrees.confirmation} />
    </>
  );
}

function RemoveConfirmation({
  confirmation,
}: {
  readonly confirmation: Worktrees["confirmation"];
}) {
  const { row, review, changed, busy, confirm, cancel } = confirmation;
  if (row === undefined) return null;
  return (
    <ConfirmNotice
      key={review?.fingerprint}
      notice="removeWorktree"
      action="Remove"
      disabled={review === undefined}
      busy={busy ? "Removing" : undefined}
      onCancel={cancel}
      onConfirm={confirm}
      title={`Remove ${row.worktree.path}?`}
    >
      {changed && "The worktree changed. "}
      {review === undefined
        ? "Checking for changes…"
        : review.count === 0
          ? "This deletes the folder, including any ignored files."
          : "This deletes the folder, including uncommitted changes and ignored files."}
      {review !== undefined && review.count > 0 && (
        <p className="mt-1 wrap-anywhere">
          {review.paths.join(", ")}
          {review.count > review.paths.length &&
            ` and ${review.count - review.paths.length} more`}
        </p>
      )}
    </ConfirmNotice>
  );
}

function activeStart(row: WorktreeRow): StartPoint | undefined {
  const { head } = row.worktree;
  if (isUnborn(head.commit)) return undefined;
  return {
    label: head.branch ?? head.commit.slice(0, 7),
    name: "",
    oid: head.commit,
  };
}

function insideMenu(event: Event | undefined) {
  return (
    event?.target instanceof Element &&
    event.target.closest("[data-slot=context-menu-content]") !== null
  );
}

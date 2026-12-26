import { IconArrowUpRight, IconPencil } from "@tabler/icons-react";
import type { BlameCommit } from "#contracts/file-blame/file-blame.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { AuthorAvatar } from "#web/features/author-avatars/author-avatar.tsx";
import { dateLabel } from "#web/features/file-history/file-history-list.tsx";

export function RangeRow({
  id,
  index,
  commit,
  selected,
  expanded,
  onOpen,
}: {
  readonly id: string;
  readonly index: number;
  readonly commit: BlameCommit | undefined;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly onOpen: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 border-border/70 border-t">
      <div
        aria-label={
          commit === undefined
            ? "Uncommitted"
            : `${commit.subject}, ${commit.author}, ${dateLabel(commit.authoredAt)}`
        }
        aria-selected={selected}
        className={`pointer-events-auto flex h-5 w-(--blame-column) cursor-default items-center gap-2 pr-3 pl-2 font-sans text-meta select-none ${
          selected ? "bg-(--cursor) text-foreground" : "text-muted-foreground"
        }`}
        data-range={index}
        id={id}
        role="option"
        tabIndex={-1}
      >
        <span className="grid size-4 shrink-0 place-items-center *:size-4">
          {commit === undefined ? (
            <IconPencil
              aria-hidden="true"
              className="text-amber-600 dark:text-amber-400"
            />
          ) : (
            <AuthorAvatar
              author={{ name: commit.author, email: commit.email }}
            />
          )}
        </span>
        {expanded ? (
          <>
            <span
              className={`min-w-0 flex-1 truncate ${commit === undefined ? "text-amber-600 dark:text-amber-400" : ""}`}
            >
              {commit?.subject ?? "Uncommitted"}
            </span>
            {commit === undefined ? null : (
              <span className="hidden shrink-0 tabular-nums @lg:inline">
                {dateLabel(commit.authoredAt)}
              </span>
            )}
          </>
        ) : null}
        {expanded && selected ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={
              commit === undefined ? "Open in Changes" : "Open details"
            }
            className="-my-1 size-5"
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            <IconArrowUpRight />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

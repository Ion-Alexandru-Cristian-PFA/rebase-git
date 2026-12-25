import { IconCheck, IconLock, IconPlus } from "@tabler/icons-react";
import { type KeyboardEvent, type MouseEvent, useId, useState } from "react";
import { ActionMenuItems } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { SearchInput } from "#web/components/ui/input.tsx";
import { writeClipboardText } from "#web/features/clipboard/write-clipboard-text.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { ChangeCount } from "#web/features/working-changes/components/change-file-section.tsx";
import {
  type WorktreeRow,
  type Worktrees,
  worktreeActions,
} from "#web/features/worktrees/worktrees.ts";
import { isPressed } from "#web/lib/keys.ts";
import { revealHiddenOption } from "#web/lib/reveal-option.ts";

const newWorktreeId = "new";
const unfiltered = 7;
const pageRows = 10;

export function WorktreeList({
  worktrees,
  onClose,
  onCreate,
}: {
  readonly worktrees: Worktrees;
  readonly onClose: () => void;
  readonly onCreate: () => void;
}) {
  const id = useId();
  const errorToast = useErrorToast();
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(false);
  if (!filters && worktrees.rows.length > unfiltered) setFilters(true);
  const rows = worktrees.rows.filter((row) =>
    `${row.name} ${row.detail}`.toLowerCase().includes(query.toLowerCase()),
  );
  const ids = [...rows.map(({ worktree }) => worktree.path), newWorktreeId];
  const [highlightedId, setHighlightedId] = useState<string>();
  if (highlightedId === undefined && rows.length > 0)
    setHighlightedId(
      (
        rows.find((row) => !row.active && row.worktree.missing !== true) ??
        rows[0]
      )?.worktree.path ?? newWorktreeId,
    );
  const highlighted =
    highlightedId !== undefined && ids.includes(highlightedId)
      ? highlightedId
      : undefined;
  const highlightedRow = rows.find(
    ({ worktree }) => worktree.path === highlighted,
  );
  const elementId = (key: string) => `${id}-${ids.indexOf(key)}`;
  const activeId =
    highlighted === undefined ? undefined : elementId(highlighted);
  const switchTo = (row: WorktreeRow) => {
    if (row.worktree.missing === true) return;
    if (!row.active) worktrees.switchTo(row);
    onClose();
  };
  const actionsFor = (row: WorktreeRow) =>
    worktreeActions(row, worktrees.writable, {
      switchTo: () => switchTo(row),
      copyPath: () =>
        void writeClipboardText(row.worktree.path).catch(() =>
          errorToast.show("copyPath"),
        ),
      unlock: () => void worktrees.unlock(row),
      remove: () => {
        if (row.worktree.missing !== true) onClose();
        worktrees.remove(row);
      },
    });
  const activate = (key: string) => {
    if (key === newWorktreeId) {
      if (worktrees.writable) onCreate();
      return;
    }
    const row = rows.find(({ worktree }) => worktree.path === key);
    if (row !== undefined) switchTo(row);
  };
  const move = (offset: number) => {
    const index = Math.max(
      0,
      Math.min(
        ids.length - 1,
        (highlighted === undefined ? -1 : ids.indexOf(highlighted)) + offset,
      ),
    );
    const next = ids[index];
    if (next === undefined) return;
    setHighlightedId(next);
    document
      .getElementById(elementId(next))
      ?.scrollIntoView({ block: "nearest" });
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "PageDown") move(pageRows);
    else if (event.key === "PageUp") move(-pageRows);
    else if (event.key === "Enter") {
      if (event.repeat || !isPressed("Enter", event)) return;
      if (highlighted === undefined) move(1);
      else if (
        !revealHiddenOption(document.getElementById(elementId(highlighted)))
      )
        activate(highlighted);
    } else if (
      activeId !== undefined &&
      highlightedRow &&
      isContextMenuKey(event)
    )
      openContextMenuAt(document.getElementById(activeId));
    else return;
    event.preventDefault();
  };
  const highlightRow = (event: MouseEvent<HTMLElement>) => {
    const key = (event.target as Element)
      .closest("[data-worktree]")
      ?.getAttribute("data-worktree");
    if (key) setHighlightedId(key);
  };
  const selectRow = (event: MouseEvent<HTMLElement>) => {
    const key = (event.target as Element)
      .closest("[data-worktree]")
      ?.getAttribute("data-worktree");
    if (key === null || key === undefined || key === newWorktreeId) {
      if (event.type === "contextmenu") event.preventDefault();
      return;
    }
    setHighlightedId(key);
  };
  return (
    <div className="flex flex-col gap-1">
      {filters ? (
        <SearchInput
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          aria-expanded="true"
          aria-label="Filter worktrees"
          autoComplete="off"
          autoFocus
          className="m-1"
          onChange={(event) => {
            setQuery(event.target.value);
            setHighlightedId(undefined);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Filter worktrees"
          role="combobox"
          spellCheck={false}
          value={query}
        />
      ) : null}
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div
              aria-busy={worktrees.counting}
              aria-label="Worktrees"
              className="flex max-h-80 flex-col gap-0.5 overflow-y-auto outline-none"
              {...(filters
                ? {}
                : {
                    "aria-activedescendant": activeId,
                    tabIndex: 0,
                    onKeyDown: handleKeyDown,
                  })}
              id={`${id}-list`}
              onContextMenu={selectRow}
              onPointerDown={selectRow}
              onPointerMove={highlightRow}
              role="listbox"
            >
              {rows.map((row) => (
                <WorktreeOption
                  key={row.worktree.path}
                  row={row}
                  elementId={elementId(row.worktree.path)}
                  highlighted={row.worktree.path === highlighted}
                  counting={worktrees.counting}
                  uncounted={worktrees.uncounted}
                  canPrune={worktrees.writable}
                  onSelect={() => switchTo(row)}
                  onPrune={() => worktrees.remove(row)}
                />
              ))}
              {rows.length > 0 ? (
                <div
                  aria-hidden="true"
                  className="mx-1 my-0.5 h-px bg-border"
                />
              ) : (
                <p role="status" className="px-2 py-1 text-muted-foreground">
                  No matching worktrees
                </p>
              )}
              <button
                aria-selected={highlighted === newWorktreeId}
                className={`flex h-8 cursor-default items-center gap-2 rounded-control px-2 text-left text-body outline-none disabled:opacity-40 ${highlighted === newWorktreeId ? "menu-selected" : ""}`}
                data-worktree={newWorktreeId}
                disabled={!worktrees.writable}
                id={elementId(newWorktreeId)}
                onClick={onCreate}
                role="option"
                tabIndex={-1}
                type="button"
              >
                <IconPlus aria-hidden="true" className="size-3.5 shrink-0" />
                New worktree…
              </button>
            </div>
          }
        />
        {highlightedRow === undefined ? null : (
          <ContextMenuContent className="w-max min-w-56 max-w-md">
            <ActionMenuItems actions={actionsFor(highlightedRow)} />
          </ContextMenuContent>
        )}
      </ContextMenu>
    </div>
  );
}

function WorktreeOption({
  row,
  elementId,
  highlighted,
  counting,
  uncounted,
  canPrune,
  onSelect,
  onPrune,
}: {
  readonly row: WorktreeRow;
  readonly elementId: string;
  readonly highlighted: boolean;
  readonly counting: boolean;
  readonly uncounted: boolean;
  readonly canPrune: boolean;
  readonly onSelect: () => void;
  readonly onPrune: () => void;
}) {
  const { worktree } = row;
  const missing = worktree.missing === true;
  return (
    <div className="relative flex" role="none">
      <button
        aria-current={row.active || undefined}
        aria-label={[
          row.name,
          row.detail,
          ...(worktree.locked === undefined ? [] : ["locked"]),
          ...(uncounted && !missing ? ["status unavailable"] : []),
          ...(row.unstaged === 0 ? [] : [`${row.unstaged} unstaged`]),
          ...(row.staged === 0 ? [] : [`${row.staged} staged`]),
        ].join(", ")}
        aria-selected={highlighted}
        className={`flex h-10 min-w-0 flex-1 cursor-default items-center gap-2 rounded-control px-2 text-left outline-none ${highlighted ? "menu-selected" : ""} ${missing ? "pr-16" : ""}`}
        data-worktree={worktree.path}
        id={elementId}
        onClick={onSelect}
        role="option"
        tabIndex={-1}
        type="button"
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          {row.active ? (
            <IconCheck aria-hidden="true" className="size-3.5" />
          ) : null}
        </span>
        <span
          className={`flex min-w-0 flex-1 flex-col ${missing ? "opacity-60" : ""}`}
        >
          <span className="truncate text-body">{row.name}</span>
          <span className="truncate text-meta text-muted-foreground">
            {row.detail}
          </span>
        </span>
        {worktree.locked === undefined ? null : (
          <IconLock
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
        {counting && !missing ? (
          <span
            aria-hidden="true"
            className="h-2 w-6 shrink-0 rounded-control bg-foreground/12"
          />
        ) : (
          <span className="flex shrink-0 items-center gap-3.5 text-meta text-muted-foreground">
            {uncounted && !missing ? "Status unavailable" : null}
            <ChangeCount section="unstaged" count={row.unstaged} />
            <ChangeCount section="staged" count={row.staged} />
          </span>
        )}
      </button>
      {missing && worktree.locked === undefined ? (
        <Button
          aria-label={`Prune ${row.name}`}
          className="absolute inset-y-0 right-2 my-auto"
          disabled={!canPrune}
          onClick={onPrune}
          size="xs"
          tabIndex={-1}
          variant="ghost"
        >
          Prune
        </Button>
      ) : null}
    </div>
  );
}

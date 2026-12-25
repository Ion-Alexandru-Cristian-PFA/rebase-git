import { IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import type { ViewedChange } from "#contracts/repository-changes/repository-changes.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  clearFilterOnEscape,
  FileListToolbar,
} from "#web/features/file-diff/file-list-toolbar.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { shortcutAria } from "#web/features/shortcuts/shortcuts.tsx";
import { StashNameField } from "#web/features/stashes/stash-name-field.tsx";
import {
  ChangeFileSection,
  type ChangeFileSectionView,
} from "#web/features/working-changes/components/change-file-section.tsx";
import {
  ConflictFileSection,
  type ConflictFileSectionView,
} from "#web/features/working-changes/conflicts/conflict-file-section.tsx";
import { ResolvedFileSection } from "#web/features/working-changes/conflicts/resolved-file-section.tsx";
import type { CheckedFiles } from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import { useNamingStash } from "#web/features/working-changes/hooks/use-naming-stash.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { useRefocus } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

type FileTreeView = ChangeFileSectionView &
  ConflictFileSectionView &
  Pick<
    WorkingChangesView,
    "active" | "choosePreferences" | "discardNotice" | "rootId"
  >;

export function ChangeFileTree({
  view,
  read,
  checkedFiles,
  filter,
  onFilter,
  onOpen,
  writable,
  act,
}: {
  readonly read: ViewedChange | null;
  readonly view: FileTreeView;
  readonly checkedFiles: CheckedFiles;
  readonly filter: string;
  readonly onFilter: (filter: string) => void;
  readonly onOpen: () => void;
  readonly writable: boolean;
  readonly act: ChangeAction;
}) {
  const { preferences } = view;
  const onlyResolved = view.conflicts.resolved.filter(
    ({ path }) => !view.changes?.staged.some((file) => file.path === path),
  );
  const list = useRef<HTMLElement>(null);
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const newUi = useNewUi();
  const stash = useNamingStash(view, writable);
  useRefocus(stash.selection, () =>
    (
      list.current?.querySelector<HTMLElement>(
        "[data-file-row][tabindex='0']",
      ) ?? document.getElementById(view.rootId)
    )?.focus(),
  );
  const unchanged =
    view.changes?.unstaged.length === 0 && view.changes.staged.length === 0;
  const empty = unchanged && view.conflicts.rows.length === 0;
  const onlyConflicts = unchanged && !empty;
  const onlyResolutions =
    view.discardBlocked !== undefined &&
    view.changes?.unstaged.length === 0 &&
    view.changes.staged.length > 0;
  return (
    <section
      className="flex h-full min-h-0 flex-col bg-background"
      aria-label="Changed files"
      ref={list}
      onKeyDown={clearFilterOnEscape(filter, onFilter)}
    >
      <FileListToolbar
        empty={empty}
        filter={filter}
        onFilter={onFilter}
        tree={preferences.tree}
        onTree={(tree) => {
          view.choosePreferences({ ...preferences, tree });
          if (!tree && view.selection !== null && "folder" in view.selection)
            view.select(null);
        }}
        region={list}
        action={
          newUi && stash.blocked === undefined && view.changes?.head != null ? (
            <Button
              className="text-muted-foreground"
              disabled={!stash.everything.enabled}
              onClick={stash.everything.run}
              size="xs"
              variant="ghost"
            >
              {stash.everything.label}
            </Button>
          ) : null
        }
      />
      {stash.selection === undefined ? null : (
        <StashNameField
          commands={stash.commands}
          onDone={stash.done}
          selection={stash.selection}
        />
      )}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-1 pb-1",
          empty && filter === "" && "pt-1",
        )}
      >
        <ConflictFileSection
          view={view}
          filter={filter}
          writable={writable}
          onOpen={onOpen}
        />
        {onlyConflicts || onlyResolutions ? null : (
          <ChangeFileSection
            view={view}
            section="unstaged"
            checkedFiles={checkedFiles}
            filter={filter}
            stash={stash}
            onOpen={onOpen}
            writable={writable}
            act={act}
            read={read}
            dock={dock}
          />
        )}
        <ResolvedFileSection
          view={view}
          files={onlyResolved}
          filter={filter}
          writable={writable}
        />
        {onlyConflicts ? null : (
          <ChangeFileSection
            view={view}
            section="staged"
            checkedFiles={checkedFiles}
            filter={filter}
            stash={stash}
            onOpen={onOpen}
            writable={writable}
            act={act}
            read={read}
            dock={dock}
          />
        )}
      </div>
      <div className="shrink-0" ref={setDock} />
      <DiscardUndo view={view} />
    </section>
  );
}

export function DiscardUndo({
  view: { active, discardNotice: notice },
}: {
  readonly view: Pick<WorkingChangesView, "active" | "discardNotice">;
}) {
  if (notice === null) return null;
  return (
    <div
      className={cn(
        "mx-2 mb-2 flex shrink-0 items-center gap-1 rounded-control border border-border bg-muted/40 py-0.5 pr-0.5 pl-2 text-meta text-muted-foreground",
        active && "[anchor-name:--discard-undo]",
      )}
    >
      <p role="status" className="wrap-anywhere min-w-0 flex-1 py-1">
        {notice.title}
        {notice.blocked === undefined ? null : `. ${notice.blocked}`}
      </p>
      {notice.blocked === undefined ? (
        <Button
          aria-label="Undo discard"
          aria-keyshortcuts={notice.last ? shortcutAria("undo") : undefined}
          size="xs"
          variant="ghost"
          className="text-foreground"
          onClick={notice.undo}
        >
          Undo
        </Button>
      ) : null}
      <Button
        aria-label="Dismiss discard"
        size="icon-xs"
        variant="ghost"
        onClick={notice.dismiss}
      >
        <IconX />
      </Button>
    </div>
  );
}

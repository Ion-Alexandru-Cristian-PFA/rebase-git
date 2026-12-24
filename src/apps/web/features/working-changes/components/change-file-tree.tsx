import { IconX } from "@tabler/icons-react";
import { useRef } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  clearFilterOnEscape,
  FileListToolbar,
} from "#web/features/file-diff/file-list-toolbar.tsx";
import {
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import {
  ChangeFileSection,
  type ChangeFileSectionView,
} from "#web/features/working-changes/components/change-file-section.tsx";
import {
  ConflictFileSection,
  type ConflictFileSectionView,
} from "#web/features/working-changes/conflicts/conflict-file-section.tsx";
import { ResolvedFileSection } from "#web/features/working-changes/conflicts/resolved-file-section.tsx";
import { useCheckedFiles } from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { cn } from "#web/lib/utils.ts";

type FileTreeView = ChangeFileSectionView &
  ConflictFileSectionView &
  Pick<WorkingChangesView, "active" | "choosePreferences" | "discardNotice">;

export function ChangeFileTree({
  view,
  filter,
  onFilter,
  onOpen,
  writable,
  act,
}: {
  readonly view: FileTreeView;
  readonly filter: string;
  readonly onFilter: (filter: string) => void;
  readonly onOpen: () => void;
  readonly writable: boolean;
  readonly act: ChangeAction;
}) {
  const { preferences } = view;
  const checkedFiles = useCheckedFiles(view.changes);
  const list = useRef<HTMLElement>(null);
  return (
    <section
      className="flex h-full min-h-0 flex-col bg-sidebar"
      aria-label="Changed files"
      ref={list}
      onKeyDown={clearFilterOnEscape(filter, onFilter)}
    >
      <FileListToolbar
        filter={filter}
        onFilter={onFilter}
        tree={preferences.tree}
        onTree={(tree) => {
          view.choosePreferences({ ...preferences, tree });
          if (!tree && view.selection !== null && "folder" in view.selection)
            view.select(null);
        }}
        region={list}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-1 pb-1">
        <ConflictFileSection
          view={view}
          filter={filter}
          writable={writable}
          onOpen={onOpen}
        />
        <ChangeFileSection
          view={view}
          section="unstaged"
          checkedFiles={checkedFiles}
          filter={filter}
          onOpen={onOpen}
          writable={writable}
          act={act}
        />
        <ResolvedFileSection view={view} filter={filter} writable={writable} />
        <ChangeFileSection
          view={view}
          section="staged"
          checkedFiles={checkedFiles}
          filter={filter}
          onOpen={onOpen}
          writable={writable}
          act={act}
        />
      </div>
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
          {notice.last ? <ShortcutKeys name="undo" /> : null}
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

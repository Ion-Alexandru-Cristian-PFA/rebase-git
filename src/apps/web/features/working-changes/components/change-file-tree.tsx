import { useRef } from "react";
import {
  clearFilterOnEscape,
  FileListToolbar,
} from "#web/features/file-diff/file-list-toolbar.tsx";
import {
  shortcutAria,
  shortcutLabel,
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

type FileTreeView = ChangeFileSectionView &
  ConflictFileSectionView &
  Pick<WorkingChangesView, "choosePreferences" | "discardNotice">;

export function ChangeFileTree({
  view,
  filter,
  onFilter,
  writable,
  act,
}: {
  readonly view: FileTreeView;
  readonly filter: string;
  readonly onFilter: (filter: string) => void;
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
        <div className="flex min-h-[40%] flex-1 basis-0 flex-col">
          <ConflictFileSection
            view={view}
            filter={filter}
            writable={writable}
          />
          <ChangeFileSection
            view={view}
            section="unstaged"
            checkedFiles={checkedFiles}
            filter={filter}
            writable={writable}
            act={act}
          />
        </div>
        <div className="flex max-h-[55%] min-h-0 shrink-0 flex-col">
          <ResolvedFileSection
            view={view}
            filter={filter}
            writable={writable}
          />
          <ChangeFileSection
            view={view}
            section="staged"
            checkedFiles={checkedFiles}
            filter={filter}
            writable={writable}
            act={act}
          />
        </div>
      </div>
      <DiscardUndo notice={view.discardNotice} />
    </section>
  );
}

export function DiscardUndo({
  notice,
}: {
  readonly notice: WorkingChangesView["discardNotice"];
}) {
  if (notice === null) return null;
  return (
    <p
      role="status"
      className="mx-2 mb-2 shrink-0 rounded-control border border-border bg-muted/40 px-2 py-1.5 text-meta text-muted-foreground"
    >
      {notice.title}
      {notice.blocked === undefined ? (
        <>
          ,{" "}
          <button
            type="button"
            aria-keyshortcuts={shortcutAria("undo")}
            className="rounded-control font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
            onClick={notice.undo}
          >
            {shortcutLabel("undo")} to undo
          </button>
        </>
      ) : (
        `. ${notice.blocked}`
      )}
    </p>
  );
}

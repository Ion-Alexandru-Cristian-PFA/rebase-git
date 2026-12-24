import { IconAlertTriangle, IconArrowDown } from "@tabler/icons-react";
import type {
  ConflictFile,
  ConflictSides,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import {
  FileListSection,
  RowLead,
} from "#web/features/file-diff/file-list-section.tsx";
import { sideName } from "#web/features/working-changes/conflicts/conflict-versions.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";

export type ConflictFileSectionView = Pick<
  WorkingChangesView,
  "conflicts" | "preferences" | "selection" | "select" | "busy" | "loading"
>;

export function ConflictFileSection({
  view,
  filter,
  writable,
  onOpen,
}: {
  readonly view: ConflictFileSectionView;
  readonly filter: string;
  readonly writable: boolean;
  readonly onOpen: () => void;
}) {
  const { conflicts } = view;
  if (conflicts.rows.length === 0) return null;
  const disabled = !writable || view.busy || view.loading;
  const chosen = (path: string) => conflicts.selected?.path === path;
  return (
    <FileListSection
      name="Conflicted files"
      title="Conflicts"
      look={{
        Icon: IconAlertTriangle,
        className: "text-destructive",
      }}
      files={conflicts.rows}
      tree={view.preferences.tree}
      filter={filter}
      chosen={(row) => chosen(row.key)}
      current={(row) => chosen(row.key)}
      onMove={(row) => {
        if (row.file !== undefined)
          view.select({ section: "conflicts", path: row.key });
      }}
    >
      {(row, { collapsed, toggle, tabIndex }) => {
        const conflict = row.file;
        if (conflict === undefined)
          return (
            <button
              type="button"
              data-file-row={row.key}
              tabIndex={tabIndex}
              className="flex h-full min-w-0 flex-1 items-center gap-2 text-left outline-none"
              aria-label={`Folder ${row.key}`}
              aria-expanded={!collapsed.has(row.key)}
              onClick={() => toggle(row.key)}
            >
              <RowLead row={row} collapsed={collapsed} />
              <span className="truncate text-body">{row.name}/</span>
            </button>
          );
        const { path, file, rename } = conflict;
        return (
          <>
            <button
              type="button"
              data-file-row={row.key}
              tabIndex={tabIndex}
              className="flex h-full min-w-20 flex-1 items-center gap-2 text-left outline-none"
              aria-label={`Conflict ${path}`}
              aria-pressed={chosen(path)}
              onClick={() => {
                view.select({ section: "conflicts", path });
                onOpen();
              }}
            >
              <RowLead row={row} collapsed={collapsed} />
              <span className="truncate">{row.name}</span>
            </button>
            {conflicts.confirming === path ? (
              <Confirmation
                title="Conflict markers remain"
                action="Mark resolved anyway"
                busy={view.busy}
                disabled={disabled}
                onCancel={conflicts.cancel}
                onConfirm={() => void conflicts.resolve(path, true)}
                className="min-w-0 flex-nowrap"
              />
            ) : (
              <>
                {file ? (
                  <span className="min-w-0 max-w-[45%] truncate text-badge text-muted-foreground">
                    {rename === undefined
                      ? conflictLabel(
                          file,
                          conflicts.sides,
                          conflicts.progress.of(path) !== undefined,
                        )
                      : "both renamed"}
                  </span>
                ) : null}
                {rename === undefined ? (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Mark ${path} resolved`}
                    tabIndex={tabIndex}
                    disabled={
                      disabled ||
                      file === undefined ||
                      conflicts.progress.draft(path) !== undefined
                    }
                    onClick={() => void conflicts.resolve(path, false)}
                  >
                    <IconArrowDown />
                  </Button>
                ) : null}
                <span className="size-7 shrink-0 sm:size-6" />
              </>
            )}
          </>
        );
      }}
    </FileListSection>
  );
}

function conflictLabel(
  file: ConflictFile,
  sides: ConflictSides | undefined,
  merged: boolean,
) {
  const { openRegions } = file;
  if (openRegions > 0)
    return `${openRegions} ${openRegions === 1 ? "conflict" : "conflicts"}`;
  if (merged) return "no conflicts left";
  if (file.stages.some((stage) => stage.binary)) return "binary";
  switch (file.kind) {
    case "both-modified":
      return "both changed";
    case "both-added":
      return "both added";
    case "both-deleted":
      return "both deleted";
    case "deleted-in-current":
      return `deleted in ${sideName(sides, "current")}`;
    case "deleted-in-incoming":
      return `deleted in ${sideName(sides, "incoming")}`;
    case "added-in-current":
      return `added in ${sideName(sides, "current")}`;
    case "added-in-incoming":
      return `added in ${sideName(sides, "incoming")}`;
  }
}

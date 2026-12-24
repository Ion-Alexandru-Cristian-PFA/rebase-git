import { IconArrowBackUp, IconCircleCheck } from "@tabler/icons-react";
import { useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import {
  FileListSection,
  RowLead,
} from "#web/features/file-diff/file-list-section.tsx";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import type { ConflictFileSectionView } from "#web/features/working-changes/conflicts/conflict-file-section.tsx";

const nothing = () => false;

export function ResolvedFileSection({
  view,
  filter,
  writable,
}: {
  readonly view: ConflictFileSectionView;
  readonly filter: string;
  readonly writable: boolean;
}) {
  const { conflicts } = view;
  const [asked, setAsked] = useState<{
    readonly path: string;
    readonly revision: string;
  }>();
  const disabled = !writable || view.busy || view.loading;
  if (conflicts.resolved.length === 0) return null;
  return (
    <FileListSection
      name="Resolved files"
      title="Resolved"
      look={{ Icon: IconCircleCheck, className: "text-success" }}
      grow={false}
      files={conflicts.resolved}
      tree={false}
      filter={filter}
      chosen={nothing}
    >
      {(row, { collapsed, tabIndex }) => {
        const { file } = row;
        if (file === undefined) return null;
        const { path, revision } = file;
        const name = fileName(path);
        return (
          <>
            <RowLead row={row} collapsed={collapsed} />
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate">{name}</span>
              <span className="truncate text-meta text-muted-foreground">
                {path.slice(0, -name.length - 1)}
              </span>
            </span>
            {asked?.path === path && asked.revision === revision ? (
              <Confirmation
                title="Replace file?"
                action="Restore"
                busy={view.busy}
                disabled={disabled}
                onCancel={() => setAsked(undefined)}
                onConfirm={() => {
                  setAsked(undefined);
                  void conflicts.restore(file);
                }}
                className="min-w-0 flex-nowrap"
              />
            ) : (
              <Button
                variant="ghost"
                size="icon-xs"
                data-file-row={row.key}
                tabIndex={tabIndex}
                aria-label={`Restore conflict in ${path}`}
                disabled={disabled}
                onClick={() => setAsked({ path, revision })}
              >
                <IconArrowBackUp />
              </Button>
            )}
          </>
        );
      }}
    </FileListSection>
  );
}

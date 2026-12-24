import { IconArrowBackUp, IconCircleCheck } from "@tabler/icons-react";
import { useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import {
  FileListSection,
  RowLead,
} from "#web/features/file-diff/file-list-section.tsx";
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
      {(row, { collapsed }) => {
        const { file } = row;
        if (file === undefined) return null;
        const { path, revision } = file;
        return (
          <>
            <RowLead row={row} collapsed={collapsed} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{row.name}</span>
              <span className="truncate text-badge text-muted-foreground">
                {path.slice(0, -row.name.length)}
              </span>
            </span>
            {asked?.path === path && asked.revision === revision ? (
              <Confirmation
                title="Replace the resolved file?"
                action="Restore conflict"
                busy={view.busy}
                disabled={disabled}
                onCancel={() => setAsked(undefined)}
                onConfirm={() => {
                  setAsked(undefined);
                  void conflicts.restore(file);
                }}
                className="shrink-0 flex-nowrap"
              />
            ) : (
              <Button
                variant="ghost"
                size="icon-xs"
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

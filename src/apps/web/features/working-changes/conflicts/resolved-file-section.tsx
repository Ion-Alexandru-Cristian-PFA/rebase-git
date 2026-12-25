import { IconArrowBackUp, IconCircleCheck } from "@tabler/icons-react";
import { type ComponentProps, useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  FileListSection,
  RowLead,
} from "#web/features/file-diff/file-list-section.tsx";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import type { ConflictFileSectionView } from "#web/features/working-changes/conflicts/conflict-file-section.tsx";

const nothing = () => false;

export function ResolvedFileSection({
  view,
  files,
  filter,
  writable,
}: {
  readonly view: ConflictFileSectionView;
  readonly files: ConflictFileSectionView["conflicts"]["resolved"];
  readonly filter: string;
  readonly writable: boolean;
}) {
  const { conflicts } = view;
  const [asked, setAsked] = useState<{
    readonly path: string;
    readonly revision: string;
  }>();
  const disabled = !writable || view.busy || view.loading;
  if (files.length === 0) return null;
  const question = files.find(
    ({ path, revision }) => asked?.path === path && asked.revision === revision,
  );
  return (
    <>
      {question === undefined ? null : (
        <RestoreQuestion
          path={question.path}
          disabled={disabled}
          onCancel={() => setAsked(undefined)}
          onConfirm={() => {
            setAsked(undefined);
            void conflicts.restore(question);
          }}
        />
      )}
      <FileListSection
        name="Resolved files"
        title="Resolved"
        look={{ Icon: IconCircleCheck, className: "text-success" }}
        files={files}
        tree={view.preferences.tree}
        filter={filter}
        chosen={nothing}
      >
        {(row, { collapsed, toggle, tabIndex }) => {
          const { file } = row;
          if (file === undefined)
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
          const { path, revision } = file;
          const name = fileName(path);
          return (
            <>
              <RowLead row={row} collapsed={collapsed} />
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-sidebar-accent-foreground">
                  {name}
                </span>
                {view.preferences.tree ? null : (
                  <span className="truncate text-meta text-muted-foreground">
                    {path.slice(0, -name.length - 1)}
                  </span>
                )}
              </span>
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
            </>
          );
        }}
      </FileListSection>
    </>
  );
}

export function RestoreQuestion({
  path,
  ...props
}: Omit<ComponentProps<typeof ConfirmNotice>, "title" | "target" | "action"> & {
  readonly path: string;
}) {
  return (
    <ConfirmNotice
      {...props}
      action="Restore conflict"
      title={`Discard your resolution of ${path}?`}
      target={path}
    />
  );
}

import type {
  ChangedLines,
  ChangeSection,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { SectionTitle } from "#web/components/ui/section-title.tsx";
import {
  DiffStack,
  type FilePlace,
} from "#web/features/file-diff/diff-stack.tsx";
import ChangeDiffViewer from "#web/features/working-changes/components/change-diff-viewer.tsx";
import {
  changeActionId,
  sectionActions,
} from "#web/features/working-changes/components/hunk-actions.tsx";
import { useChangeDiff } from "#web/features/working-changes/hooks/use-working-changes.ts";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";

export interface StackedChange {
  readonly key: string;
  readonly path: string;
  readonly section: ChangeSection;
  readonly lines: ChangedLines;
}

type ViewerProps = Omit<
  Parameters<typeof ChangeDiffViewer>[0],
  "view" | "writable" | "fileMenu" | "stacked"
>;

export default function ChangeStack({
  view,
  files,
  active,
  onActive,
  writable,
  fileMenu,
  viewer,
}: {
  readonly view: WorkingChangesView;
  readonly files: readonly StackedChange[];
  readonly active: string;
  readonly onActive: (file: StackedChange) => void;
  readonly writable: (path: string) => boolean;
  readonly fileMenu: (change: StackedChange) => readonly Action[];
  readonly viewer: ViewerProps;
}) {
  const firstStaged = files.find(({ section }) => section === "staged");
  return (
    <DiffStack
      label="Changed file diffs"
      files={files}
      {...(firstStaged !== undefined &&
        firstStaged !== files[0] && {
          divider: {
            above: firstStaged.key,
            content: (
              <h3 className="flex h-8 items-center border-border border-b bg-sidebar px-3 text-body text-muted-foreground">
                <SectionTitle title="Staged" />
              </h3>
            ),
          },
        })}
      active={active}
      onActive={onActive}
    >
      {(change, place) => (
        <StackedChangeDiff
          place={place}
          change={change}
          focusNext={beside(files, change).map((near) =>
            changeActionId(near.section, near.path, "file"),
          )}
          view={view}
          writable={writable(change.path)}
          fileMenu={() => fileMenu(change)}
          viewer={viewer}
        />
      )}
    </DiffStack>
  );
}

function StackedChangeDiff({
  view,
  change: { section, path },
  place,
  focusNext,
  writable,
  fileMenu,
  viewer,
}: {
  readonly view: WorkingChangesView;
  readonly change: StackedChange;
  readonly place: FilePlace;
  readonly focusNext: readonly string[];
  readonly writable: boolean;
  readonly fileMenu: () => readonly Action[];
  readonly viewer: ViewerProps;
}) {
  const diff = useChangeDiff(
    view.scope,
    { section, path },
    view.changes,
    view.active,
  );
  const { action, label } = sectionActions[section];
  const { active } = place;
  const stacked = {
    ...place,
    action: (
      <Button
        className="ml-1"
        disabled={!writable || view.busy || view.loading}
        focusableWhenDisabled
        id={changeActionId(section, path, "file")}
        onClick={() =>
          void view.act(
            action,
            section,
            { _tag: "Files", paths: [path] },
            focusNext,
          )
        }
        size="xs"
        variant="outline"
      >
        {label} file<span className="sr-only"> {path}</span>
      </Button>
    ),
  };
  return (
    <ChangeDiffViewer
      {...viewer}
      view={{
        ...view,
        diff,
        selection: { section, path },
        active: view.active && active,
      }}
      hunk={active ? viewer.hunk : null}
      ignoreRule={active ? viewer.ignoreRule : null}
      writable={writable}
      fileMenu={fileMenu}
      stacked={stacked}
    />
  );
}

function beside(files: readonly StackedChange[], change: StackedChange) {
  const at = files.indexOf(change);
  return [files[at + 1], files[at - 1]].filter((file) => file !== undefined);
}

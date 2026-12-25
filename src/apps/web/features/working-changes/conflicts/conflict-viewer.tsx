import { useEffect, useEffectEvent } from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type { ConflictFile } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import {
  ExpandToggle,
  FilesPaneToggle,
} from "#web/features/file-diff/diff-pane.tsx";
import { ConflictMerge } from "#web/features/working-changes/conflicts/conflict-merge.tsx";
import {
  ConflictVersions,
  RenameChoices,
} from "#web/features/working-changes/conflicts/conflict-versions.tsx";
import { WholeFileMenu } from "#web/features/working-changes/conflicts/whole-file-menu.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";

type ConflictView = Pick<WorkingChangesView, "conflicts" | "busy" | "loading">;

export function ConflictViewer({
  view,
  scope,
  writable,
  fileMenu,
}: {
  readonly view: ConflictView;
  readonly scope: WorktreeScope;
  readonly writable: boolean;
  readonly fileMenu: () => readonly Action[];
}) {
  const { conflicts } = view;
  const { path, file, rename } = conflicts.selected ?? {};
  const document =
    conflicts.document?.file.path === path ? conflicts.document : undefined;
  useExpandedWhile(file !== undefined && mergesInline(file));
  if (document !== undefined)
    return (
      <ConflictMerge
        key={document.file.path}
        conflicts={conflicts}
        input={{ ...scope, path: document.file.path }}
        document={document}
        writable={writable}
        fileMenu={fileMenu}
      />
    );
  if (rename !== undefined)
    return (
      <RenameChoices
        key={rename.revision}
        rename={rename}
        sides={conflicts.sides}
        disabled={!writable || view.busy || view.loading}
        onChoose={(choice) => void conflicts.chooseRename(rename, choice)}
      />
    );
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col bg-background"
      aria-label="Conflict"
    >
      <div className="flex shrink-0 items-center gap-2 border-border border-b p-2">
        <span className="min-w-0 flex-1 truncate px-1 text-meta font-medium">
          {file?.path}
        </span>
        <FilesPaneToggle />
        <ExpandToggle />
        {file ? (
          <WholeFileMenu
            file={file}
            sides={conflicts.sides}
            disabled={!writable || view.busy || view.loading}
            onChoose={(choice) => conflicts.choose([file.path], choice)}
          />
        ) : null}
      </div>
      {conflicts.documentProblem ? (
        <p
          role="alert"
          className="shrink-0 border-border border-b px-3 py-2 text-meta text-destructive"
        >
          {conflicts.documentProblem}
        </p>
      ) : null}
      {file !== undefined &&
      (conflicts.wholeFileOnly || conflicts.documentProblem !== null) ? (
        <ConflictVersions file={file} scope={scope} sides={conflicts.sides} />
      ) : conflicts.documentProblem !== null ? null : (
        <div className="flex flex-1 items-center justify-center text-control text-muted-foreground">
          Loading conflict…
        </div>
      )}
    </section>
  );
}

function useExpandedWhile(active: boolean) {
  const panel = usePanelFeature();
  const expanded = useEffectEvent(() => panel?.expanded === true);
  const expand = panel?.expand;
  useEffect(() => {
    if (!active || expand === undefined || expanded()) return;
    expand(true);
    return () => expand(false);
  }, [active, expand]);
}

function mergesInline(file: ConflictFile) {
  const present = new Set(file.stages.map((stage) => stage.side));
  return (
    present.has("current") &&
    present.has("incoming") &&
    file.stages.every((stage) => !stage.binary)
  );
}

import { useVirtualizer, Virtualizer } from "@pierre/diffs/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChangedFile,
  ChangeSection,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  DiffContent,
  diffVirtualizerConfig,
} from "#web/features/file-diff/diff-content.tsx";
import { DiffDisplayControls } from "#web/features/file-diff/diff-display-controls.tsx";
import { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";
import { FileHeader } from "#web/features/file-diff/file-preview.tsx";
import { LineCounts } from "#web/features/file-diff/file-row-name.tsx";
import { fileFilter } from "#web/features/file-diff/file-tree.ts";
import type { useLargeFiles } from "#web/features/large-files/large-files.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { focusAfterFiles } from "#web/features/working-changes/components/change-file-row.tsx";
import {
  changeActionId,
  DiscardAndAct,
  hunkAnnotations,
  useDiffHunks,
  usePointedHunk,
} from "#web/features/working-changes/components/hunk-actions.tsx";
import {
  type FolderSelection,
  inFolder,
} from "#web/features/working-changes/hooks/use-change-selection.ts";
import { useChangeDiff } from "#web/features/working-changes/hooks/use-working-changes.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";

type FolderView = Pick<
  WorkingChangesView,
  | "changes"
  | "preferences"
  | "choosePreferences"
  | "scope"
  | "active"
  | "busy"
  | "loading"
  | "discardBlocked"
>;

export default function FolderDiff({
  view,
  folder,
  filter,
  writable,
  blocked,
  act,
}: {
  readonly view: FolderView;
  readonly writable: boolean;
  readonly blocked: ReturnType<typeof useLargeFiles>["blocked"];
  readonly act: ChangeAction;
  readonly folder: FolderSelection;
  readonly filter: string;
}) {
  const region = useRef<HTMLElement>(null);
  const matches = fileFilter(filter);
  const files = (view.changes?.[folder.section] ?? []).filter(
    ({ path }) => inFolder(folder.folder, path) && matches(path),
  );
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col bg-background"
      aria-label={`Diff of ${folder.folder}`}
      ref={region}
    >
      <DiffDisplayControls
        expanded={false}
        preferences={view.preferences}
        onPreferences={view.choosePreferences}
        region={region}
      />
      <Virtualizer
        className="min-h-0 flex-1 overflow-auto"
        config={diffVirtualizerConfig}
      >
        {files.map((file, index) => (
          <FolderFile
            key={file.path}
            view={view}
            section={folder.section}
            file={file}
            index={index}
            order={files}
            writable={writable && !blocked([file.path])}
            act={act}
          />
        ))}
      </Virtualizer>
    </section>
  );
}

function FolderFile({
  view,
  section,
  file,
  index,
  order,
  writable,
  act,
}: {
  readonly view: FolderView;
  readonly section: ChangeSection;
  readonly file: ChangedFile;
  readonly index: number;
  readonly order: readonly ChangedFile[];
  readonly writable: boolean;
  readonly act: ChangeAction;
}) {
  const virtualizer = useVirtualizer();
  const article = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const diff = useChangeDiff(
    view.scope,
    near ? { section, path: file.path } : null,
    view.changes,
    view.active,
  );
  useEffect(() => {
    const root = virtualizer?.getRoot();
    if (near || article.current === null || !(root instanceof HTMLElement))
      return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) setNear(true);
      },
      { root, rootMargin: "50% 0px" },
    );
    observer.observe(article.current);
    return () => observer.disconnect();
  }, [near, virtualizer]);
  const shown = diff.value ?? null;
  const { metadata } = useMemo(
    () => createChangeDiffModel(shown, file.previousPath),
    [shown, file.previousPath],
  );
  const hunks = useDiffHunks(shown, metadata);
  const pointed = usePointedHunk(hunks, shown?.revision);
  const newUi = useNewUi();
  const disabled = !writable || view.busy || view.loading || diff.outdated;
  const discardDisabled = disabled || view.discardBlocked !== undefined;
  const fileAction = (path: string) => changeActionId(section, path, "file");
  const focusAfter = () => [
    ...[file, order[index + 1], order[index - 1]].flatMap((near) =>
      near === undefined ? [] : [fileAction(near.path)],
    ),
    ...focusAfterFiles(
      section,
      order.map(({ path }) => path),
      [file.path],
      file.path,
    ),
  ];
  return (
    <article
      aria-label={file.path}
      ref={article}
      className="border-border border-b"
    >
      {shown === null ? (
        <div style={{ height: estimatedHeight(file) }}>
          <FileHeader
            path={file.path}
            previousPath={file.previousPath}
            actions={<LineCounts lines={file.lines} />}
          />
        </div>
      ) : (
        <DiffContent
          diff={shown}
          read={diff}
          previousPath={file.previousPath}
          metadata={metadata}
          preferences={view.preferences}
          selection={{ range: pointed.range ?? null, hunk: true }}
          headerActions={
            <DiscardAndAct
              id={fileAction(file.path)}
              section={section}
              target={file.path}
              named="file"
              disabled={disabled}
              discardDisabled={discardDisabled}
              discardHidden={view.discardBlocked !== undefined}
              onAct={(action) =>
                void act(
                  action,
                  section,
                  { _tag: "Files", paths: [file.path] },
                  focusAfter(),
                )
              }
            />
          }
          hunkAnnotations={
            newUi && !view.preferences.hideWhitespace
              ? hunkAnnotations(hunks, {
                  section,
                  path: file.path,
                  onPoint: pointed.onPoint,
                  disabled,
                  discardDisabled,
                  discardHidden: view.discardBlocked !== undefined,
                  run: (action, lines, focusNext) =>
                    void act(
                      action,
                      section,
                      {
                        _tag: "Lines",
                        path: file.path,
                        revision: shown.revision,
                        lines,
                      },
                      [...focusNext, ...focusAfter()],
                    ),
                })
              : undefined
          }
        />
      )}
    </article>
  );
}

function estimatedHeight({ lines }: ChangedFile) {
  return 44 + 20 * (lines === null ? 4 : lines.added + lines.removed + 6);
}

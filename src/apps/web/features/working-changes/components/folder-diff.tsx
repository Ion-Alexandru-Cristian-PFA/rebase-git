import { useVirtualizer, Virtualizer } from "@pierre/diffs/react";
import { useEffect, useRef, useState } from "react";
import type {
  ChangedFile,
  ChangeSection,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { FileIcon } from "#web/components/ui/file-icon.tsx";
import {
  DiffContent,
  diffVirtualizerConfig,
} from "#web/features/file-diff/diff-content.tsx";
import { DiffDisplayControls } from "#web/features/file-diff/diff-display-controls.tsx";
import { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";
import { LineCounts } from "#web/features/file-diff/file-row-name.tsx";
import { fileFilter } from "#web/features/file-diff/file-tree.ts";
import { changeSectionLabels } from "#web/features/working-changes/components/change-file-section.tsx";
import {
  type FolderSelection,
  inFolder,
} from "#web/features/working-changes/hooks/use-change-selection.ts";
import { useChangeDiff } from "#web/features/working-changes/hooks/use-working-changes.ts";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";

type FolderView = Pick<
  WorkingChangesView,
  "changes" | "preferences" | "choosePreferences" | "scope" | "active"
>;

export default function FolderDiff({
  view,
  folder,
  filter,
}: {
  readonly view: FolderView;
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
        {files.length === 0 ? (
          <p className="p-4 text-body text-muted-foreground">
            No matching files
          </p>
        ) : null}
        {files.map((file) => (
          <FolderFile
            key={file.path}
            view={view}
            section={folder.section}
            file={file}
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
}: {
  readonly view: FolderView;
  readonly section: ChangeSection;
  readonly file: ChangedFile;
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
  const { metadata } = createChangeDiffModel(
    diff.value ?? null,
    file.previousPath,
  );
  return (
    <article
      aria-label={file.path}
      ref={article}
      className="border-border border-b"
    >
      {diff.value === undefined ? (
        <div
          className="flex items-start gap-2 px-3 pt-2.5 text-body text-muted-foreground"
          style={{ height: estimatedHeight(file) }}
        >
          <FileIcon path={file.path} />
          <span className="min-w-0 truncate">{file.path}</span>
          <LineCounts lines={file.lines} className="ml-auto" />
        </div>
      ) : (
        <DiffContent
          diff={diff.value}
          metadata={metadata}
          pathNote={changeSectionLabels[section]}
          preferences={view.preferences}
          expandContext={false}
        />
      )}
    </article>
  );
}

function estimatedHeight({ lines }: ChangedFile) {
  return 36 + 20 * (lines === null ? 4 : lines.added + lines.removed + 6);
}

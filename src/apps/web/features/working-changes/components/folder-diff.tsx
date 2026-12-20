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
}: {
  readonly view: FolderView;
  readonly folder: FolderSelection;
}) {
  const region = useRef<HTMLElement>(null);
  const files = (view.changes?.[folder.section] ?? []).filter((file) =>
    inFolder(folder.folder, file.path),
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
  const [place, setPlace] = useState<{
    readonly near: boolean;
    readonly height?: number;
  }>({ near: false });
  const diff = useChangeDiff(
    view.scope,
    place.near ? { section, path: file.path } : null,
    view.changes,
    view.active,
    place.near,
  );
  useEffect(() => {
    const root = virtualizer?.getRoot();
    if (article.current === null || !(root instanceof HTMLElement)) return;
    const observer = new IntersectionObserver(
      (records) => {
        const record = records.at(-1);
        if (record !== undefined)
          setPlace({
            near: record.isIntersecting,
            height: record.boundingClientRect.height,
          });
      },
      { root, rootMargin: "50% 0px" },
    );
    observer.observe(article.current);
    return () => observer.disconnect();
  }, [virtualizer]);
  const { metadata } = createChangeDiffModel(
    diff.value ?? null,
    file.previousPath,
  );
  return (
    <article
      aria-label={file.path}
      ref={article}
      className="border-border border-b"
      style={
        diff.value === undefined
          ? { height: place.height ?? estimatedHeight(file) }
          : undefined
      }
    >
      {diff.value === undefined ? (
        <div className="flex items-start gap-2 px-3 pt-2.5 text-body text-muted-foreground">
          <FileIcon path={file.path} />
          <span className="min-w-0 truncate">{file.path}</span>
          <LineCounts lines={file.lines} className="ml-auto" />
        </div>
      ) : (
        <DiffContent
          diff={diff.value}
          metadata={metadata}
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

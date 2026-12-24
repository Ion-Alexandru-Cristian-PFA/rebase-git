import {
  type DiffLineAnnotation,
  type FileDiff as FileDiffInstance,
  type SelectedLineRange,
  VirtualizedFileDiff,
  type Virtualizer as VirtualizerInstance,
} from "@pierre/diffs";
import { FileDiff, useVirtualizer, Virtualizer } from "@pierre/diffs/react";
import { IconFileDiff } from "@tabler/icons-react";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useRef,
  useState,
} from "react";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import type { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { NotDownloaded } from "#web/features/large-files/large-files.tsx";
import { useTheme } from "#web/features/theme/theme.ts";

export const diffThemes = { dark: "pierre-dark", light: "pierre-light" };

export const diffSurfaceCSS =
  ":host { --diffs-bg: var(--repository); background-color: var(--repository); }";

export const diffVirtualizerConfig = {
  overscrollSize: 600,
  intersectionObserverMargin: 1200,
};

const splitMinWidth = 480;

export type RevealRange = (range: SelectedLineRange) => boolean;

export interface HunkAnnotations {
  readonly anchors: DiffLineAnnotation<number>[];
  readonly render: (hunk: number) => ReactNode;
}

type Metadata = ReturnType<typeof createChangeDiffModel>["metadata"];

interface DiffContentProps {
  readonly focus?: { readonly start: number; readonly end: number } | undefined;
  readonly diff: ChangeDiff;
  readonly metadata: Metadata;
  readonly preferences: DiffPreferences;
  readonly expandContext: boolean;
  readonly loadWhole?: (() => Promise<ChangeDiff>) | undefined;
  readonly selection?: {
    readonly range: SelectedLineRange | null;
    readonly onChange: (range: SelectedLineRange | null) => void;
  };
  readonly onRender?: (reveal: RevealRange) => void;
  readonly hunkAnnotations?: HunkAnnotations | undefined;
  readonly pathNote?: string | undefined;
}

export function DiffContent(props: DiffContentProps) {
  const { diff, metadata, preferences } = props;
  const outer = useVirtualizer();
  const [splitFits, measure] = useSplitFits();
  const split = preferences.split && splitFits;
  return metadata ? (
    <div ref={measure} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {outer === undefined ? (
        <Virtualizer
          className="min-h-0 flex-1 overflow-auto"
          config={diffVirtualizerConfig}
        >
          <DiffFile {...props} metadata={metadata} split={split} />
        </Virtualizer>
      ) : (
        <DiffFile {...props} metadata={metadata} split={split} />
      )}
    </div>
  ) : diff.kind === "missing" ? (
    <NotDownloaded
      path={diff.path}
      bytes={Math.max(diff.beforeBytes, diff.afterBytes)}
      commits={diff.largeFileCommits ?? []}
    />
  ) : diff.kind === "image" ? (
    <div className="grid min-h-0 flex-1 grid-cols-2 gap-3 overflow-auto p-3">
      {(["before", "after"] as const).map((side) => (
        <figure key={side} className="min-w-0">
          <figcaption className="mb-2 text-meta text-muted-foreground">
            {side === "before" ? "Before" : "After"}
          </figcaption>
          {diff[side] ? (
            <img
              alt={`${side} ${diff.path}`}
              src={`data:${diff.mime};base64,${diff[side]}`}
              className="max-w-full object-contain"
            />
          ) : (
            <p className="text-meta text-muted-foreground">No file</p>
          )}
        </figure>
      ))}
    </div>
  ) : (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center text-muted-foreground">
      <IconFileDiff className="size-8" />
      <p className="text-body">
        {diff.kind === "conflict"
          ? "Resolve this file's merge conflict before committing."
          : diff.kind === "large"
            ? "This file is too large for an inline preview."
            : diff.kind === "text"
              ? diff.before === diff.after
                ? "File metadata changed."
                : "This diff could not be displayed."
              : `${diff.kind === "binary" ? "Binary file" : diff.kind === "symlink" ? "Symbolic link" : "Submodule"} changed.`}
      </p>
      {diff.beforeBytes === diff.afterBytes ? null : (
        <p className="text-meta">
          {diff.beforeBytes.toLocaleString()} →{" "}
          {diff.afterBytes.toLocaleString()} bytes
        </p>
      )}
    </div>
  );
}

function useSplitFits() {
  const [fits, setFits] = useState(true);
  const measure = useCallback((element: HTMLElement | null) => {
    if (element === null) return;
    const update = () => {
      const width = element.clientWidth;
      if (width > 0) setFits(width >= splitMinWidth);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [fits, measure] as const;
}

function DiffFile({
  diff,
  metadata,
  preferences,
  expandContext,
  loadWhole,
  selection,
  focus,
  onRender,
  hunkAnnotations,
  pathNote,
  split,
}: DiffContentProps & {
  readonly metadata: NonNullable<Metadata>;
  readonly split: boolean;
}) {
  const theme = useTheme();
  const virtualizer = useVirtualizer();
  const revealed = useRef<object>(undefined);
  const focused =
    focus === undefined ? null : { ...focus, side: "additions" as const };
  return (
    <FileDiff<number>
      className="min-h-px"
      style={
        {
          "--diffs-font-family": "var(--font-mono)",
          "--diffs-font-size": "var(--text-meta)",
          "--diffs-line-height": "20px",
        } as CSSProperties
      }
      fileDiff={metadata}
      {...(pathNote === undefined
        ? {}
        : {
            renderHeaderFilenameSuffix: () => (
              <span className="font-sans text-meta text-muted-foreground">
                {pathNote}
              </span>
            ),
          })}
      {...(hunkAnnotations === undefined
        ? {}
        : {
            lineAnnotations: hunkAnnotations.anchors,
            renderAnnotation: ({ metadata }) =>
              hunkAnnotations.render(metadata),
          })}
      selectedLines={selection?.range ?? focused}
      options={{
        theme: diffThemes,
        themeType: theme,
        unsafeCSS: diffSurfaceCSS,
        diffStyle: split ? "split" : "unified",
        overflow: preferences.wrap ? "wrap" : "scroll",
        expandUnchanged: expandContext && !metadata.isPartial,
        expansionLineCount: 10,
        ...(loadWhole === undefined
          ? {}
          : {
              loadDiffFiles: async () =>
                wholeFiles(diff.revision, await loadWhole()),
            }),
        enableLineSelection: selection !== undefined,
        ...(selection === undefined
          ? {}
          : { onLineSelectionEnd: selection.onChange }),
        onPostRender: (container, instance, phase) => {
          if (phase === "unmount") return;
          const reveal = (range: SelectedLineRange) =>
            revealRange(container, instance, virtualizer, range);
          queueMicrotask(() => {
            if (
              focused !== null &&
              revealed.current !== focus &&
              reveal(focused)
            )
              revealed.current = focus;
            onRender?.(reveal);
          });
        },
      }}
    />
  );
}

function revealRange(
  container: HTMLElement,
  instance: FileDiffInstance<number>,
  virtualizer: VirtualizerInstance | undefined,
  range: SelectedLineRange,
) {
  const row = (line: number, side: SelectedLineRange["side"]) =>
    container.shadowRoot?.querySelector(
      `[data-line="${line}"][data-line-type="${side === "deletions" ? "change-deletion" : "change-addition"}"]`,
    );
  const first =
    row(range.start, range.side) ??
    (range.side === "deletions"
      ? null
      : container.shadowRoot?.querySelector(
          `:is([data-additions], [data-unified]) [data-line="${range.start}"][data-line-type^="context"]`,
        ));
  if (first) {
    row(range.end, range.endSide ?? range.side)?.scrollIntoView({
      block: "nearest",
    });
    first.scrollIntoView({ block: "nearest" });
    return true;
  }
  const root = virtualizer?.getRoot();
  const position =
    instance instanceof VirtualizedFileDiff
      ? instance.getLinePosition(range.start, range.side)
      : undefined;
  if (
    virtualizer === undefined ||
    position === undefined ||
    !(root instanceof HTMLElement) ||
    root.clientHeight === 0
  )
    return false;
  virtualizer.scrollTo({
    top:
      virtualizer.getOffsetInScrollContainer(container) +
      position.top -
      root.clientHeight / 3,
  });
  return false;
}

function wholeFiles(
  revision: string,
  { kind, path, before, after, ...whole }: ChangeDiff,
) {
  if (kind !== "text" || whole.revision !== revision)
    throw new Error("The file changed before its unchanged lines loaded.");
  return {
    oldFile: { name: path, contents: before ?? "" },
    newFile: { name: path, contents: after ?? "" },
  };
}

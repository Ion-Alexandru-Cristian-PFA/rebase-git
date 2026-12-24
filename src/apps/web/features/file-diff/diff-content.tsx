import {
  type DiffLineAnnotation,
  type FileDiff as FileDiffInstance,
  type SelectedLineRange,
  VirtualizedFileDiff,
  type Virtualizer as VirtualizerInstance,
} from "@pierre/diffs";
import { FileDiff, useVirtualizer, Virtualizer } from "@pierre/diffs/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useRef,
  useState,
} from "react";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import type { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";
import {
  diffFacts,
  FilePreview,
} from "#web/features/file-diff/file-preview.tsx";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import type { DiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { useTheme } from "#web/features/theme/theme.ts";

export const diffThemes = { dark: "pierre-dark", light: "pierre-light" };

export const diffSurfaceCSS =
  ":host { --diffs-bg: var(--repository); background-color: var(--repository); } ::slotted([slot=header-filename-suffix]) { flex-shrink: 99; min-width: 0; overflow: hidden; text-overflow: ellipsis; } [data-additions-count] { order: -1; } [data-line] span { color: light-dark(oklch(from var(--diffs-token-light, var(--diffs-light)) min(l, 0.44) c h), oklch(from var(--diffs-token-dark, var(--diffs-dark)) max(l, 0.78) c h)); }";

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
  readonly read: DiffRead;
  readonly metadata: Metadata;
  readonly preferences: DiffPreferences;
  readonly selection?: {
    readonly range: SelectedLineRange | null;
    readonly edit?: {
      readonly onChange: (range: SelectedLineRange | null) => void;
      readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
      readonly ref?: RefObject<HTMLDivElement | null>;
    };
  };
  readonly onRender?: (reveal: RevealRange) => void;
  readonly hunkAnnotations?: HunkAnnotations | undefined;
  readonly previousPath?: string | null;
  readonly pathNote?: string | undefined;
  readonly headerActions?: ReactNode;
}

export function DiffContent(props: DiffContentProps) {
  const { metadata, preferences } = props;
  const outer = useVirtualizer();
  const [splitFits, measure] = useSplitFits();
  const split = preferences.split && splitFits;
  return metadata && metadata.hunks.length > 0 ? (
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
  ) : (
    <FilePreview {...props} />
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
  read: { expanded, loadWhole },
  preferences,
  selection,
  focus,
  onRender,
  hunkAnnotations,
  pathNote,
  headerActions,
  split,
}: DiffContentProps & {
  readonly metadata: NonNullable<Metadata>;
  readonly split: boolean;
}) {
  const edit = selection?.edit;
  const theme = useTheme();
  const virtualizer = useVirtualizer();
  const revealed = useRef<object>(undefined);
  const focused =
    focus === undefined ? null : { ...focus, side: "additions" as const };
  const note = [
    ...diffFacts(diff),
    ...(pathNote === undefined ? [] : [pathNote]),
  ].join(" · ");
  const content = (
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
      {...(note === ""
        ? {}
        : {
            renderHeaderFilenameSuffix: () => (
              <span className="font-sans text-meta text-muted-foreground">
                {note}
              </span>
            ),
          })}
      {...(headerActions === undefined
        ? {}
        : { renderHeaderMetadata: () => headerActions })}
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
        expandUnchanged: expanded && !metadata.isPartial,
        expansionLineCount: 10,
        ...(loadWhole === undefined
          ? {}
          : {
              loadDiffFiles: async () =>
                wholeFiles(diff.revision, await loadWhole()),
            }),
        enableLineSelection: edit !== undefined,
        ...(edit === undefined
          ? {}
          : { onLineSelectionEnd: (range) => edit.onChange(range) }),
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
  return edit === undefined ? (
    content
  ) : (
    <div
      role="listbox"
      aria-label="Changed lines"
      aria-multiselectable
      tabIndex={0}
      className="outline-none focus-visible:ring-1 focus-visible:ring-ring/60 focus-visible:ring-inset"
      onKeyDown={edit.onKeyDown}
      ref={edit.ref}
    >
      {content}
    </div>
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

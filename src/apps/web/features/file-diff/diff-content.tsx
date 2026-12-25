import {
  type DiffLineAnnotation,
  type FileDiff as FileDiffInstance,
  type SelectedLineRange,
  VirtualizedFileDiff,
  type Virtualizer as VirtualizerInstance,
} from "@pierre/diffs";
import {
  FileDiff,
  type FileDiffProps,
  useVirtualizer,
  Virtualizer,
} from "@pierre/diffs/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import {
  clearMatches,
  type DiffFind,
  findCSS,
  markMatches,
  showColumns,
} from "#web/features/file-diff/diff-find.tsx";
import {
  fileHunks,
  linesPairedApart,
} from "#web/features/file-diff/diff-lines.ts";
import {
  type createChangeDiffModel,
  unifiedDiff,
} from "#web/features/file-diff/diff-model.ts";
import {
  nameSeparators,
  operateSeparators,
} from "#web/features/file-diff/diff-separators.ts";
import {
  diffFacts,
  FilePreview,
} from "#web/features/file-diff/file-preview.tsx";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import type { DiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { useTheme } from "#web/features/theme/theme.ts";
import { cn } from "#web/lib/utils.ts";

const revealMargin = 60;
const contextLine = 20;
export const diffScroller = "overflow-auto";

export const diffThemes = {
  dark: "pierre-dark-protanopia-deuteranopia",
  light: "pierre-light-protanopia-deuteranopia",
};

export const diffSurfaceCSS = `:host { --diffs-min-number-column-width: 3ch; --diffs-bg: var(--repository); --diffs-bg-addition-emphasis-override: light-dark(#92d1a3, #1b5944); --diffs-bg-deletion-emphasis-override: light-dark(#f2a29c, #80403f); --diffs-addition-color-override: light-dark(#126f35, var(--success)); --diffs-bg-addition-override: light-dark(lab(50 -74 41), var(--success)); --diffs-bg-addition-number-override: light-dark(lab(50 -74 41), var(--success)); --diffs-deletion-color-override: light-dark(#c62828, var(--destructive)); --diffs-modified-color-override: light-dark(#0284c7, var(--info)); --diffs-fg-number-override: var(--muted-foreground); --diffs-bg-selection-override: var(--foreground); --diffs-bg-selection-number-override: var(--foreground); --diffs-selection-number-fg: var(--foreground); background-color: var(--repository); } ::slotted([slot=header-filename-suffix]) { flex-shrink: 99; min-width: 0; overflow: hidden; text-overflow: ellipsis; } [data-additions-count] { order: -1; } [data-gutter-buffer=annotation] { --diffs-annotation-bg: var(--diffs-bg); } [data-line] { scroll-margin-block: ${revealMargin}px; } [data-overflow=wrap] [data-line] { padding-inline-start: calc(1ch + var(--hang, 0ch)); text-indent: calc(-1 * var(--hang, 0ch)); } [data-line][data-selected-line], [data-column-number][data-selected-line], [data-gutter-buffer][data-selected-line] { --mix-selection-light: 100%; --mix-selection-dark: 100%; } [data-column-number][data-selected-line], [data-gutter-buffer][data-selected-line] { background-image: linear-gradient(var(--marked-number, var(--selected-focused)) 0 0); } [data-column-number][data-selected-line] { font-weight: var(--marked-weight, 600); } :host(.selects-additions) [data-deletions] [data-selected-line], :host(.selects-deletions) [data-additions] [data-selected-line] { --marked-number: transparent; --marked-weight: 400; } [data-line-type=change-deletion][data-column-number]::before { background-image: linear-gradient(0deg, var(--diffs-bg-deletion) 40%, var(--diffs-deletion-base) 40%); background-size: 100% calc(1lh / round(1lh / 10px)); } [data-separator=line-info-basic] { height: 24px; } [data-separator=line-info-basic][data-expand-index] [data-separator-wrapper][data-separator-multi-button] { grid-template: 100% / 50% 50% auto; } [data-separator-multi-button] [data-expand-button] { grid-area: 1 / 1; min-width: 0; border: 0; } [data-separator-multi-button] [data-expand-down] { grid-column: 2; border-right: 2px solid var(--diffs-bg); } [data-separator-wrapper][data-separator-multi-button] [data-separator-content] { grid-area: 1 / 3; } :host(.steps-hunk) [data-column-number][data-selected-line] { color: light-dark(#525252, #bcbcbc); } :host(.steps-hunk) [data-line-type=change-addition][data-column-number][data-selected-line] { color: light-dark(#065f46, var(--success)); } :host(.steps-hunk) [data-line-type=change-deletion][data-column-number][data-selected-line] { color: light-dark(#a61b1b, #ff9992); } [data-expand-button]:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; color: var(--foreground); } [data-separator-content] { color: var(--muted-foreground); } [data-separator-content][data-context]::after { content: attr(data-context); margin-left: 2ch; overflow: hidden; font-family: var(--font-mono); text-overflow: ellipsis; white-space: nowrap; } [data-line] span { color: light-dark(oklch(from var(--diffs-token-light, var(--diffs-light)) min(l, 0.44) c h), oklch(from var(--diffs-token-dark, var(--diffs-dark)) max(l, 0.78) c h)); } [data-line] [data-diff-span], [data-line] [data-diff-span] span { color: light-dark(oklch(from var(--diffs-token-light, var(--diffs-light)) min(l, 0.36) c h), oklch(from var(--diffs-token-dark, var(--diffs-dark)) max(l, 0.87) c h)); } [data-line-type=change-addition] [data-diff-span] { --edge: light-dark(#126f35, var(--success)); } [data-line-type=change-deletion] [data-diff-span] { --edge: light-dark(#c62828, var(--destructive)); } [data-line] [data-diff-span] { box-shadow: inset 0 -1px var(--edge); } [data-line] [data-diff-span][data-short] { border-radius: 2px; background-color: var(--edge); box-shadow: none; } [data-line] [data-diff-span][data-short], [data-line] [data-diff-span][data-short] span { color: light-dark(#ffffff, #0c0c0c); } [data-line] [data-diff-span][data-long] { box-shadow: none; } [data-line-type=change-deletion] [data-diff-span][data-short] { --edge: light-dark(#a61b1b, #ff9992); }`;

const selectableLinesCSS =
  " [data-column-number][data-line-type^=change][data-hovered]:not([data-selected-line]) { background-color: color-mix(in srgb, var(--foreground) 10%, var(--diffs-computed-selected-line-bg)); } [data-column-number]:hover { cursor: pointer; } [data-column-number]:not([data-selected-line]):hover { color: var(--foreground); background-color: color-mix(in srgb, var(--foreground) 14%, var(--repository)); }";

export const diffVirtualizerConfig = {
  overscrollSize: 600,
  intersectionObserverMargin: 1200,
};

const diffMetrics = {
  hunkLineCount: 50,
  lineHeight: 20,
  diffHeaderHeight: 44,
  hunkSeparatorHeight: 24,
  spacing: 8,
};

const splitMinWidth = 480;

export type RevealRange = (range: SelectedLineRange) => boolean;

export interface HunkAnnotations {
  readonly anchors: DiffLineAnnotation<number>[];
  readonly render: (hunk: number) => ReactNode;
}

type Metadata = ReturnType<typeof createChangeDiffModel>["metadata"];

interface LineFocus {
  readonly start: number;
  readonly end: number;
}

interface DiffContentProps {
  readonly focus?: LineFocus | undefined;
  readonly diff: ChangeDiff;
  readonly read: DiffRead;
  readonly metadata: Metadata;
  readonly preferences: DiffPreferences;
  readonly selection?: {
    readonly range: SelectedLineRange | null;
    readonly hunk: boolean;
    readonly edit?: {
      readonly onSplit: (split: boolean) => void;
      readonly onChange: (range: SelectedLineRange | null) => void;
      readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
      readonly ref?: RefObject<HTMLDivElement | null>;
    };
  };
  readonly onRender?: (reveal: RevealRange) => void;
  readonly find?: DiffFind | undefined;
  readonly hunkAnnotations?: HunkAnnotations | undefined;
  readonly previousPath?: string | null;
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
          className={`${diffScroller} min-h-0 flex-1 bg-repository [scrollbar-gutter:stable]`}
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
  find,
  hunkAnnotations,
  headerActions,
  split,
}: DiffContentProps & {
  readonly metadata: NonNullable<Metadata>;
  readonly split: boolean;
}) {
  const edit = selection?.edit;
  const showSplit = useEffectEvent((split: boolean) => edit?.onSplit(split));
  useEffect(() => showSplit(split), [split]);
  const theme = useTheme();
  const virtualizer = useVirtualizer();
  const latest = useRef({ edit, find, focus, onRender, loadWhole });
  useLayoutEffect(() => {
    latest.current = { edit, find, focus, onRender, loadWhole };
  });
  const revealed = useRef<object>(undefined);
  const focusedSeparator = useRef<{ index: string; place: number }>(undefined);
  const shown = useRef<{
    readonly container: HTMLElement;
    readonly reveal: RevealRange;
  }>(undefined);
  const matchShown = useRef<DiffFind["current"]>(undefined);
  const mark = useCallback(() => {
    const { find } = latest.current;
    if (shown.current === undefined || find === undefined) return;
    const [chosen] = markMatches(shown.current.container, find);
    if (chosen === undefined || matchShown.current === find.current) return;
    matchShown.current = find.current;
    showColumns(chosen);
  }, []);
  const revealFocus = useCallback(() => {
    const { focus } = latest.current;
    if (
      focus !== undefined &&
      revealed.current !== focus &&
      shown.current?.reveal(focusedRange(focus))
    )
      revealed.current = focus;
  }, []);
  useEffect(() => {
    if (focus !== undefined) revealFocus();
  }, [focus, revealFocus]);
  const finding = find !== undefined;
  const query = find?.query;
  const match = find?.current;
  useEffect(() => {
    if (query !== undefined || match !== undefined) mark();
  }, [query, match, mark]);
  useEffect(() => {
    if (!finding) return;
    const container = shown.current?.container;
    return () => {
      for (const owner of [container, shown.current?.container])
        if (owner !== undefined) clearMatches(owner);
    };
  }, [finding]);
  const note = diffFacts(diff).join(" · ");
  const { revision } = diff;
  const { wrap } = preferences;
  const withHeader = headerActions !== undefined;
  const selectable = edit !== undefined;
  const loadable = loadWhole !== undefined;
  const shownDiff = useMemo(
    () => (split ? metadata : unifiedDiff(metadata)),
    [split, metadata],
  );
  const options = useMemo(
    (): NonNullable<FileDiffProps<number, undefined>["options"]> => ({
      disableFileHeader: !withHeader,
      theme: diffThemes,
      themeType: theme,
      unsafeCSS:
        diffSurfaceCSS + findCSS + (selectable ? selectableLinesCSS : ""),
      hunkSeparators: "line-info-basic",
      diffStyle: split ? "split" : "unified",
      overflow: wrap ? "wrap" : "scroll",
      expandUnchanged: expanded && !metadata.isPartial,
      expansionLineCount: 10,
      ...(loadable
        ? {
            loadDiffFiles: async () =>
              wholeFiles(revision, await latest.current.loadWhole?.()),
          }
        : {}),
      enableLineSelection: selectable,
      lineHoverHighlight: selectable ? "number" : "disabled",
      ...(selectable
        ? {
            onLineSelectionEnd: (range) => latest.current.edit?.onChange(range),
          }
        : {}),
      onPostRender: (container, instance, phase) => {
        if (phase === "unmount") return;
        nameSeparators(container, metadata);
        operateSeparators(container, focusedSeparator);
        if (!split) clearMispairedChanges(container, metadata);
        markShortChanges(container);
        if (wrap) hangWrappedLines(container);
        const reveal = (range: SelectedLineRange) =>
          revealRange(container, instance, virtualizer, range);
        shown.current = { container, reveal };
        queueMicrotask(() => {
          mark();
          revealFocus();
          latest.current.onRender?.(reveal);
        });
      },
    }),
    [
      withHeader,
      theme,
      selectable,
      split,
      wrap,
      expanded,
      metadata,
      loadable,
      revision,
      virtualizer,
      revealFocus,
      mark,
    ],
  );
  const content = (
    <FileDiff<number>
      className={cn("min-h-px", selectedSide(selection))}
      style={
        {
          "--diffs-font-family": "var(--font-mono)",
          "--diffs-header-font-family": "var(--font-sans)",
          "--diffs-bg-separator-override":
            "color-mix(in srgb, var(--hover) 50%, var(--repository))",
          "--diffs-font-size": "var(--text-meta)",
          "--diffs-line-height": "20px",
          ...(selection?.hunk
            ? {
                "--marked-number": "light-dark(#cdcdcd, #424242)",
                "--marked-weight": 500,
              }
            : {}),
        } as CSSProperties
      }
      fileDiff={shownDiff}
      metrics={diffMetrics}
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
      selectedLines={
        selection?.range ?? (focus === undefined ? null : focusedRange(focus))
      }
      options={options}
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

function selectedSide(selection: DiffContentProps["selection"]) {
  if (selection === undefined || selection.range === null) return undefined;
  if (selection.hunk) return "steps-hunk";
  const { side = "additions", endSide = side } = selection.range;
  return side === endSide ? `selects-${side}` : undefined;
}

function focusedRange({ start, end }: LineFocus): SelectedLineRange {
  return { start, end, side: "additions" };
}

const tabWidth = 2;
const maximumHang = 24;

export function hangWrappedLines(container: HTMLElement) {
  const lines =
    container.shadowRoot?.querySelectorAll<HTMLElement>("[data-line]") ?? [];
  for (const line of lines) {
    const [indent = ""] = /^[ \t]*/.exec(line.textContent) ?? [];
    const tabs = indent.split("\t").length - 1;
    const width =
      tabs > 0 ? tabs * tabWidth : indent.length > 0 ? indent.length + 2 : 0;
    line.style.setProperty("--hang", `${Math.min(width, maximumHang)}ch`);
  }
}

export function isShortChange(text: string) {
  return text.length <= 4;
}

export function isLongChange(text: string) {
  return text.length > 8 && text.trim() !== "";
}

function clearMispairedChanges(
  container: HTMLElement,
  metadata: NonNullable<Metadata>,
) {
  for (const { deleted, added } of linesPairedApart(fileHunks(metadata)))
    for (const change of container.shadowRoot?.querySelectorAll(
      `:is([data-line="${deleted}"][data-line-type="change-deletion"], [data-line="${added}"][data-line-type="change-addition"]) [data-diff-span]`,
    ) ?? [])
      change.removeAttribute("data-diff-span");
}

function markShortChanges(container: HTMLElement) {
  for (const change of container.shadowRoot?.querySelectorAll(
    "[data-diff-span]",
  ) ?? []) {
    const text = change.textContent ?? "";
    if (isShortChange(text)) change.setAttribute("data-short", "");
    if (isLongChange(text)) change.setAttribute("data-long", "");
  }
}

function revealRange(
  container: HTMLElement,
  instance: FileDiffInstance<number>,
  virtualizer: VirtualizerInstance | undefined,
  range: SelectedLineRange,
) {
  const first = shownRow(container, range.start, range.side);
  if (first) {
    const last =
      shownRow(container, range.end, range.endSide ?? range.side) ?? first;
    const scroller = container.closest(`.${diffScroller}`);
    const height =
      last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
    if (height > (scroller?.clientHeight ?? 0) - revealMargin) {
      first.scrollIntoView({ block: "start" });
      scroller?.scrollBy({ top: revealMargin - contextLine });
      return true;
    }
    last.scrollIntoView({ block: "nearest" });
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

export function showsRange(region: HTMLElement, range: SelectedLineRange) {
  const container = region.querySelector<HTMLElement>("diffs-container");
  const view = container?.closest(`.${diffScroller}`);
  if (container == null || view == null) return false;
  const first = changedRow(container, range.start, range.side);
  if (first == null) return false;
  const { top, bottom } = view.getBoundingClientRect();
  const lead = first.getBoundingClientRect();
  if (lead.height > bottom - top - revealMargin)
    return lead.top >= top - 1 && lead.top <= top + revealMargin + 1;
  if (lead.top < top || lead.bottom > bottom) return false;
  const last = changedRow(container, range.end, range.endSide ?? range.side);
  const end = last?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY;
  return end <= bottom || end - lead.top > bottom - top - revealMargin;
}

function shownRow(
  container: HTMLElement,
  line: number,
  side: SelectedLineRange["side"],
) {
  return (
    changedRow(container, line, side) ??
    (side === "deletions"
      ? undefined
      : container.shadowRoot?.querySelector(
          `:is([data-additions], [data-unified]) [data-line="${line}"][data-line-type^="context"]`,
        ))
  );
}

function changedRow(
  container: HTMLElement,
  line: number,
  side: SelectedLineRange["side"],
) {
  return container.shadowRoot?.querySelector(
    `[data-line="${line}"][data-line-type="${side === "deletions" ? "change-deletion" : "change-addition"}"]`,
  );
}

function wholeFiles(revision: string, whole: ChangeDiff | undefined) {
  if (whole?.kind !== "text" || whole.revision !== revision)
    throw new Error("The file changed.");
  const { path, before, after } = whole;
  return {
    oldFile: { name: path, contents: before ?? "" },
    newFile: { name: path, contents: after ?? "" },
  };
}

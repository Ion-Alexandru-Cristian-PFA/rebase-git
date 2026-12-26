import { File, Virtualizer } from "@pierre/diffs/react";
import { IconChevronRight } from "@tabler/icons-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
} from "react";
import type { BlameCommit } from "#contracts/file-blame/file-blame.contract.ts";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { copyCommitMenu } from "#web/features/clipboard/copy-commit-menu.ts";
import type { CommitInput } from "#web/features/commit-inspection/commit-input.ts";
import type {
  LineSpan,
  ShownRange,
} from "#web/features/file-blame/blame-ranges.ts";
import type { BlameInput } from "#web/features/file-blame/file-blame.ts";
import { RangeRow } from "#web/features/file-blame/range-row.tsx";
import { useBlameViewport } from "#web/features/file-blame/use-blame-viewport.ts";
import {
  diffSurfaceCSS,
  diffThemes,
  diffVirtualizerConfig,
} from "#web/features/file-diff/diff-content.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { useTheme } from "#web/features/theme/theme.ts";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";
import { focusWasLost } from "#web/lib/focus.ts";
import { listKeyIndex } from "#web/lib/list-key-index.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

const blameCSS = `${diffSurfaceCSS} :host, pre, [data-code] { background-color: transparent; } [data-code] { padding-left: var(--blame-column); } [data-line-annotation] { z-index: 4; } [data-annotation-content] { position: static; }`;

const expandedStore = createStoredStore(
  "rebase:blame-commits-expanded:v1",
  (saved) => saved === true,
  { followOtherWindows: true },
);

export interface BlameHandlers {
  readonly onSelectCommit?: ((oid: string) => void) | undefined;
  readonly onOpenDetails?: ((input: CommitInput) => void) | undefined;
}

type BlameLinesProps = BlameHandlers & {
  readonly input: BlameInput;
  readonly takesFocus: boolean;
  readonly text: string;
  readonly ranges: readonly ShownRange[];
  readonly commits: ReadonlyMap<string, BlameCommit>;
  readonly shown: LineSpan;
  readonly onShown: (lines: LineSpan) => void;
  readonly selectedLine: number | undefined;
  readonly onSelectLine: (line: number) => void;
};

export function BlameLines(props: BlameLinesProps) {
  const expanded = useStore(expandedStore);
  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col">
      <div
        className={`flex min-h-0 flex-1 flex-col ${
          expanded
            ? "[--blame-column:10rem] @lg:[--blame-column:18.75rem]"
            : "[--blame-column:2rem]"
        }`}
      >
        <Virtualizer
          className="min-h-0 flex-1 overflow-auto bg-[linear-gradient(to_right,color-mix(in_srgb,var(--foreground)_4%,var(--repository))_calc(var(--blame-column)-1px),var(--border)_0_var(--blame-column),transparent_0)] bg-repository has-focus-visible:ring-1 has-focus-visible:ring-sidebar-ring has-focus-visible:ring-inset"
          config={diffVirtualizerConfig}
        >
          <BlameList {...props} expanded={expanded} />
        </Virtualizer>
        <button
          aria-expanded={expanded}
          aria-label="Commits"
          className="absolute top-1/2 left-(--blame-column) z-10 grid h-8 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-sm border border-border bg-background text-muted-foreground outline-none hover:border-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => expandedStore.set(!expanded)}
          type="button"
        >
          <IconChevronRight
            aria-hidden="true"
            className={`size-3 ${expanded ? "rotate-180" : ""}`}
          />
        </button>
      </div>
    </div>
  );
}

function BlameList({
  input,
  takesFocus,
  text,
  ranges,
  commits,
  shown,
  onShown,
  selectedLine,
  onSelectLine,
  expanded,
  onSelectCommit,
  onOpenDetails,
}: BlameLinesProps & { readonly expanded: boolean }) {
  const { path, line } = input;
  const theme = useTheme();
  const layout = useMemo(() => ({ text, expanded }), [text, expanded]);
  const viewport = useBlameViewport(line, layout, onShown);
  const dispatch = usePanelFeature()?.dispatch;
  const errorToast = useErrorToast();
  const listId = useId();
  const follow = useEffectEvent((target: number) => {
    onSelectLine(target);
    viewport.revealLine(target);
  });
  useEffect(() => {
    if (line !== undefined) follow(line);
  }, [line]);
  useEffect(() => {
    if (takesFocus && focusWasLost())
      document.getElementById(listId)?.focus({ preventScroll: true });
  }, [takesFocus, listId]);
  const found =
    selectedLine === undefined ? -1 : rangeContaining(ranges, selectedLine);
  const selected = found < 0 ? undefined : found;
  const file = useMemo(() => ({ name: path, contents: text }), [path, text]);
  const lineAnnotations = useMemo(
    () =>
      ranges.flatMap((range, index) =>
        range.start > 1 && range.oid !== undefined
          ? [{ lineNumber: range.start - 1, metadata: index }]
          : [],
      ),
    [ranges],
  );
  const commitOf = (range: ShownRange) =>
    range.oid == null ? undefined : commits.get(range.oid);
  const rowId = (index: number) => `${listId}-${index}`;
  const active = selected === undefined ? undefined : ranges[selected];

  const awaitsCommit = useRef(false);
  const activeOid = active?.oid;
  const followCommit = useEffectEvent((oid: string) => onSelectCommit?.(oid));
  useEffect(() => {
    if (activeOid === undefined || !awaitsCommit.current) return;
    awaitsCommit.current = false;
    if (activeOid !== null) followCommit(activeOid);
  }, [activeOid]);

  const pick = (range: ShownRange, line: number) => {
    onSelectLine(range.oid === undefined ? line : range.start);
    awaitsCommit.current = range.oid === undefined;
    if (range.oid != null) onSelectCommit?.(range.oid);
  };
  const select = (index: number, fromBelow = false) => {
    const range = ranges[index];
    if (range === undefined) return;
    const target =
      range.oid === undefined && fromBelow
        ? range.start + range.count - 1
        : range.start;
    pick(range, target);
    const element = document.getElementById(rowId(index));
    if (element === null) viewport.revealLine(target);
    else element.scrollIntoView({ block: "nearest" });
  };
  const open = (range: ShownRange) => {
    const commit = commitOf(range);
    if (range.oid === null) dispatch?.({ type: "open", kind: "changes" });
    else if (commit !== undefined)
      onOpenDetails?.({
        oid: commit.oid,
        path: commit.path,
        lines: {
          start: range.originalLine,
          end: range.originalLine + range.count - 1,
        },
      });
  };
  const actionsFor = (range: ShownRange | undefined): readonly Action[] => {
    if (range === undefined) return [];
    if (range.oid === null)
      return [
        {
          id: "openChanges",
          label: "Open in Changes",
          keys: shortcutKeys("openDetails"),
          enabled: dispatch !== undefined,
          run: () => open(range),
        },
      ];
    const commit = commitOf(range);
    if (commit === undefined)
      return [
        {
          id: "loading",
          label: "Loading commit…",
          enabled: false,
          run: () => {},
        },
      ];
    const previous = commit.previous;
    return [
      {
        id: "openCommit",
        label: "Open details",
        keys: shortcutKeys("openDetails"),
        enabled: onOpenDetails !== undefined,
        run: () => open(range),
      },
      {
        id: "blameBefore",
        label: "Blame before this commit",
        enabled: previous !== null && dispatch !== undefined,
        run: () => {
          if (previous !== null)
            dispatch?.({
              type: "open",
              kind: "blame",
              input: {
                _tag: "Blame",
                path: previous.path,
                revision: previous.oid,
                line: range.originalLine,
                from: { ...input, line: range.start },
              },
            });
        },
      },
      copyCommitMenu(commit, errorToast),
    ];
  };

  const lineAt = (event: MouseEvent<HTMLElement>) => {
    for (const target of event.nativeEvent.composedPath()) {
      if (!(target instanceof HTMLElement)) continue;
      const row = target.dataset.range;
      if (row !== undefined) return ranges[Number(row)]?.start ?? 0;
      const line = Number(
        target.getAttribute("data-line") ??
          target.getAttribute("data-column-number"),
      );
      if (line > 0) return line;
    }
    return 0;
  };
  const rangeAt = (event: MouseEvent<HTMLElement>) =>
    rangeContaining(ranges, lineAt(event));
  const onClick = (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    const { target } = event;
    const row =
      target instanceof Element ? target.closest("[data-range]") : null;
    if (row !== null) select(rangeAt(event));
  };
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    const range = ranges[rangeAt(event)];
    if (range !== undefined) pick(range, lineAt(event));
  };
  const onDoubleClick = (event: MouseEvent<HTMLElement>) => {
    const range = ranges[rangeAt(event)];
    if (range !== undefined) open(range);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = listKeyIndex(event, selected ?? -1, ranges.length);
    if (target !== undefined)
      select(target, event.key === "ArrowUp" || event.key === "End");
    else if (event.key === "Enter" && active !== undefined) open(active);
    else if (isContextMenuKey(event) && selected !== undefined)
      openContextMenuAt(document.getElementById(rowId(selected)));
    else return;
    event.preventDefault();
  };

  const row = (index: number) => {
    const range = ranges[index];
    if (range === undefined || range.oid === undefined) return null;
    return (
      <RangeRow
        expanded={expanded}
        id={rowId(index)}
        index={index}
        commit={commitOf(range)}
        selected={index === selected}
        onOpen={() => open(range)}
      />
    );
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div
            aria-activedescendant={
              selected === undefined ? undefined : rowId(selected)
            }
            aria-label="Blamed lines"
            className="relative outline-none"
            id={listId}
            onClick={onClick}
            onContextMenuCapture={onContextMenu}
            onDoubleClick={onDoubleClick}
            onKeyDown={onKeyDown}
            role="listbox"
            tabIndex={0}
          >
            <div className="absolute inset-x-0 top-0 z-10">{row(0)}</div>
            <File
              className="min-h-px"
              style={
                {
                  "--diffs-font-family": "var(--font-mono)",
                  "--diffs-header-font-family": "var(--font-sans)",
                  "--diffs-font-size": "var(--text-meta)",
                  "--diffs-gap-block": "0px",
                  "--diffs-line-height": "20px",
                } as CSSProperties
              }
              file={file}
              lineAnnotations={lineAnnotations}
              renderAnnotation={(annotation) =>
                annotation.lineNumber >= shown.start - 1 &&
                annotation.lineNumber <= shown.end
                  ? row(annotation.metadata)
                  : null
              }
              options={{
                theme: diffThemes,
                themeType: theme,
                overflow: "wrap",
                disableFileHeader: true,
                unsafeCSS: blameCSS,
                onPostRender: (container, instance, phase) => {
                  if (phase !== "unmount")
                    viewport.rendered(container, instance);
                },
              }}
            />
          </div>
        }
      />
      <ContextMenuContent className="w-max min-w-48 max-w-md">
        <ActionMenuItems actions={actionsFor(active)} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function rangeContaining(ranges: readonly ShownRange[], line: number) {
  return ranges.findIndex(
    (range) => line >= range.start && line < range.start + range.count,
  );
}

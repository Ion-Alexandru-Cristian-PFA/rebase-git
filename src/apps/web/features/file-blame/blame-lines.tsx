import { File, Virtualizer } from "@pierre/diffs/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useState,
} from "react";
import type {
  BlameCommit,
  BlameRange,
} from "#contracts/file-blame/file-blame.contract.ts";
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

const blameCSS = `${diffSurfaceCSS}\n[data-line-annotation] { min-height: 24px; }`;

export interface BlameHandlers {
  readonly onSelectCommit?: ((oid: string) => void) | undefined;
  readonly onOpenDetails?: ((input: CommitInput) => void) | undefined;
}

type BlameLinesProps = BlameHandlers & {
  readonly input: BlameInput;
  readonly takesFocus: boolean;
  readonly text: string;
  readonly ranges: readonly BlameRange[];
  readonly commits: readonly BlameCommit[];
};

export function BlameLines(props: BlameLinesProps) {
  return (
    <Virtualizer
      className="min-h-0 flex-1 overflow-auto has-focus-visible:ring-1 has-focus-visible:ring-sidebar-ring has-focus-visible:ring-inset"
      config={diffVirtualizerConfig}
    >
      <BlameList {...props} />
    </Virtualizer>
  );
}

function BlameList({
  input,
  takesFocus,
  text,
  ranges,
  commits,
  onSelectCommit,
  onOpenDetails,
}: BlameLinesProps) {
  const { path, line } = input;
  const theme = useTheme();
  const viewport = useBlameViewport(line, text);
  const dispatch = usePanelFeature()?.dispatch;
  const errorToast = useErrorToast();
  const listId = useId();
  const [selectedLine, setSelectedLine] = useState(line);
  const follow = useEffectEvent((target: number) => {
    setSelectedLine(target);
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
  const commitsByOid = useMemo(
    () => new Map(commits.map((commit) => [commit.oid, commit])),
    [commits],
  );
  const file = useMemo(() => ({ name: path, contents: text }), [path, text]);
  const lineAnnotations = useMemo(
    () =>
      ranges.flatMap((range, index) =>
        range.start > 1
          ? [{ lineNumber: range.start - 1, metadata: index }]
          : [],
      ),
    [ranges],
  );
  const commitOf = (range: BlameRange | undefined) =>
    range?.oid == null ? undefined : commitsByOid.get(range.oid);
  const rowId = (index: number) => `${listId}-${index}`;
  const active = selected === undefined ? undefined : ranges[selected];

  const select = (index: number) => {
    const range = ranges[index];
    if (range === undefined) return;
    setSelectedLine(range.start);
    if (range.oid !== null) onSelectCommit?.(range.oid);
    const element = document.getElementById(rowId(index));
    if (element === null) viewport.revealLine(range.start);
    else element.scrollIntoView({ block: "nearest" });
  };
  const open = (range: BlameRange) => {
    const commit = commitOf(range);
    if (commit === undefined) dispatch?.({ type: "open", kind: "changes" });
    else
      onOpenDetails?.({
        oid: commit.oid,
        path: commit.path,
        lines: {
          start: range.originalLine,
          end: range.originalLine + range.count - 1,
        },
      });
  };
  const actionsFor = (range: BlameRange | undefined): readonly Action[] => {
    if (range === undefined) return [];
    const commit = commitOf(range);
    if (commit === undefined)
      return [
        {
          id: "openChanges",
          label: "Open in Changes",
          keys: shortcutKeys("openDetails"),
          enabled: dispatch !== undefined,
          run: () => open(range),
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

  const rangeAt = (event: MouseEvent<HTMLElement>) => {
    for (const target of event.nativeEvent.composedPath()) {
      if (!(target instanceof HTMLElement)) continue;
      const row = target.dataset.range;
      if (row !== undefined) return Number(row);
      const line = Number(
        target.getAttribute("data-line") ??
          target.getAttribute("data-column-number"),
      );
      if (line > 0) return rangeContaining(ranges, line);
    }
    return -1;
  };
  const onClick = (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    const index = rangeAt(event);
    if (index >= 0) select(index);
  };
  const onDoubleClick = (event: MouseEvent<HTMLElement>) => {
    const range = ranges[rangeAt(event)];
    if (range !== undefined) open(range);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = listKeyIndex(event, selected ?? -1, ranges.length);
    if (target !== undefined) select(target);
    else if (event.key === "Enter" && active !== undefined) open(active);
    else if (isContextMenuKey(event) && selected !== undefined)
      openContextMenuAt(document.getElementById(rowId(selected)));
    else return;
    event.preventDefault();
  };

  const row = (index: number) => {
    const range = ranges[index];
    if (range === undefined) return null;
    return (
      <RangeRow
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
            className="outline-none"
            id={listId}
            onClick={onClick}
            onContextMenuCapture={onClick}
            onDoubleClick={onDoubleClick}
            onKeyDown={onKeyDown}
            role="listbox"
            ref={observeWidth}
            tabIndex={0}
          >
            <File
              className="min-h-px"
              style={
                {
                  "--diffs-font-family": "var(--font-mono)",
                  "--diffs-header-font-family": "var(--font-sans)",
                  "--diffs-font-size": "var(--text-meta)",
                  "--diffs-line-height": "20px",
                } as CSSProperties
              }
              file={file}
              lineAnnotations={lineAnnotations}
              renderAnnotation={(annotation) =>
                viewport.shows(annotation.lineNumber)
                  ? row(annotation.metadata)
                  : null
              }
              renderCustomHeader={() => (
                <div className="pl-(--blame-gutter)">{row(0)}</div>
              )}
              selectedLines={
                active === undefined
                  ? null
                  : {
                      start: active.start,
                      end: active.start + active.count - 1,
                    }
              }
              options={{
                theme: diffThemes,
                themeType: theme,
                overflow: "wrap",
                unsafeCSS: blameCSS,
                onPostRender: (container, instance, phase) => {
                  if (phase === "unmount") return;
                  const list = container.closest<HTMLElement>("[role=listbox]");
                  if (list !== null) measure(list);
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

function rangeContaining(ranges: readonly BlameRange[], line: number) {
  return ranges.findIndex(
    (range) => line >= range.start && line < range.start + range.count,
  );
}

function observeWidth(node: HTMLDivElement) {
  const observer = new ResizeObserver(() => measure(node));
  observer.observe(node);
  return () => observer.disconnect();
}

function measure(list: HTMLElement) {
  const gutter =
    list
      .querySelector("diffs-container")
      ?.shadowRoot?.querySelector("[data-gutter]")
      ?.getBoundingClientRect().width ?? 0;
  const row = list.clientWidth - gutter;
  setVariable(list, "--blame-gutter", `${gutter}px`);
  setVariable(list, "--blame-row", `${row}px`);
}

function setVariable(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) !== value)
    element.style.setProperty(name, value);
}

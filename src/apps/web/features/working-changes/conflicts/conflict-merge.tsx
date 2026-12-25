import {
  IconChevronDown,
  IconChevronsDown,
  IconChevronsUp,
  IconChevronUp,
} from "@tabler/icons-react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type {
  ConflictDocument,
  ConflictExcerpt,
  ConflictPath,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import { FileHeading } from "#web/features/file-diff/diff-display-controls.tsx";
import {
  ExpandToggle,
  FilesPaneToggle,
} from "#web/features/file-diff/diff-pane.tsx";
import {
  isInPopup,
  isReachable,
  isShortcut,
  isTyping,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import {
  ExcerptBlocks,
  ExcerptEditor,
  linesHeight,
  namedMarkers,
} from "#web/features/working-changes/conflicts/conflict-excerpt.tsx";
import { sideName } from "#web/features/working-changes/conflicts/conflict-versions.tsx";
import { useConflictBlocks } from "#web/features/working-changes/conflicts/use-conflict-blocks.ts";
import {
  editExcerpts,
  editedExcerpt,
  keptAfter,
  type TextEdit,
  useConflictEdits,
} from "#web/features/working-changes/conflicts/use-conflict-edits.ts";
import { useConflictFind } from "#web/features/working-changes/conflicts/use-conflict-find.ts";
import { useConflictActions } from "#web/features/working-changes/conflicts/use-conflicts.ts";
import type {
  ConflictDraft,
  ConflictEdit,
  MergeProgress,
} from "#web/features/working-changes/conflicts/use-merge-progress.ts";
import { WholeFileMenu } from "#web/features/working-changes/conflicts/whole-file-menu.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { focusWasLost } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

const diffsStyle = {
  "--diffs-font-family": "var(--font-mono)",
  "--diffs-header-font-family": "var(--font-sans)",
  "--diffs-font-size": "var(--text-meta)",
  "--diffs-line-height": "20px",
} as CSSProperties;

const shownSides = {
  current: ["current"],
  incoming: ["incoming"],
  both: ["current", "incoming"],
} as const;

const sideMarkers = { current: "marker-start", incoming: "marker-end" };

const blockLead = 48;

function keepButton(pane: HTMLElement | null, side: keyof typeof shownSides) {
  return [...(pane?.querySelectorAll("diffs-container") ?? [])]
    .map((shown) =>
      shown.shadowRoot?.querySelector<HTMLElement>(
        `[data-active-block] [data-merge-conflict-action="${side}"]`,
      ),
    )
    .find((found) => found != null);
}

function keepPressed(event: Event) {
  const [button] = event.composedPath();
  if (!(button instanceof HTMLElement)) return undefined;
  const pressed = button.dataset.mergeConflictAction;
  const side = (["current", "incoming", "both"] as const).find(
    (name) => name === pressed,
  );
  return side && { button, side };
}

function sideRows(button: HTMLElement, side: "current" | "incoming") {
  const block = button.getRootNode() as ShadowRoot;
  const [lines, marker] = [side, sideMarkers[side]].map((type) => [
    ...block.querySelectorAll(
      `[data-active-block][data-merge-conflict="${type}"]`,
    ),
  ]);
  return lines?.length ? lines : (marker ?? []);
}

function sideSpans(
  button: HTMLElement,
  pane: HTMLElement,
  side: keyof typeof shownSides,
) {
  const shown = pane.getBoundingClientRect();
  const spans = shownSides[side].map((name) => {
    const rows = sideRows(button, name).map((row) =>
      row.getBoundingClientRect(),
    );
    return {
      top: (rows[0]?.top ?? shown.top) - shown.top,
      bottom: (rows.at(-1)?.bottom ?? shown.top) - shown.top,
    };
  });
  const top = Math.min(...spans.map((span) => span.top));
  const bottom = Math.max(...spans.map((span) => span.bottom));
  return { spans, top, bottom, height: shown.height };
}

function isSeen(
  button: HTMLElement,
  pane: HTMLElement,
  side: keyof typeof shownSides,
) {
  const { spans, top, bottom, height } = sideSpans(button, pane, side);
  if (bottom - top <= height) return top >= -1 && bottom <= height + 1;
  return side === "both"
    ? spans.every((span) => span.top < height && span.bottom > 0)
    : top >= -1 && top <= Math.max(blockLead, height / 2);
}

function showSide(
  button: HTMLElement,
  pane: HTMLElement,
  side: keyof typeof shownSides,
) {
  const { spans, top, bottom, height } = sideSpans(button, pane, side);
  const room = height - (bottom - top);
  const lead = Math.min(blockLead, Math.max(room, 0));
  pane.scrollBy({
    top:
      room < 0 && side === "both"
        ? (spans.at(-1)?.top ?? 0) - height / 2
        : top - (room < 0 ? blockLead : lead),
  });
}

export function ConflictMerge({
  conflicts,
  input,
  document,
  writable,
  fileMenu,
}: {
  readonly conflicts: Pick<
    WorkingChangesView["conflicts"],
    "progress" | "showNext" | "sides" | "beside" | "visit" | "arrive"
  >;
  readonly input: ConflictPath;
  readonly document: ConflictDocument;
  readonly writable: boolean;
  readonly fileMenu: () => readonly Action[];
}) {
  const revision = document.file.revision;
  const progress = conflicts.progress.of(input.path);
  const excerpts =
    (progress?.revision === revision && !document.whole
      ? progress.excerpts
      : undefined) ?? document.excerpts;
  const [failures, setFailures] = useState(0);
  const [reached, setReached] = useState(0);
  const edits = useConflictEdits(input);
  const actions = useConflictActions(input, {
    revision: () => revision,
    onResolved: conflicts.showNext,
  });
  const total = Math.max(progress?.total ?? 0, document.file.openRegions);
  const root = useRef<HTMLElement>(null);
  const pane = useRef<HTMLElement>(null);
  const keys = useMemo(() => excerptKeys(excerpts), [excerpts]);
  const excerptKey = useCallback(
    (index: number) => keys[index] ?? String(index),
    [keys],
  );
  const draft = conflicts.progress.draft(input.path);
  const editing =
    draft === undefined ? undefined : draftedExcerpt(excerpts, draft);
  const rows = useVirtualizer({
    count: excerpts.length,
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      return editing === undefined || shown.includes(editing)
        ? shown
        : [...shown, editing].sort((left, right) => left - right);
    },
    getScrollElement: () => pane.current,
    getItemKey: excerptKey,
    estimateSize: (index) => excerptHeight(excerpts[index]),
    overscan: 2,
  });
  rows.shouldAdjustScrollPositionOnItemSizeChange = ({ end }, _change, list) =>
    end <= (list.scrollOffset ?? 0);
  const blocks = useConflictBlocks(excerpts, pane, rows);
  const current = sideName(conflicts.sides, "current");
  const incoming = sideName(conflicts.sides, "incoming");
  const searched = useMemo(
    () =>
      excerpts.map(({ line, text }, index) =>
        draft !== undefined && index === editing
          ? { line: draft.line, text: draft.text }
          : { line, text: namedMarkers(text, current, incoming) },
      ),
    [draft, editing, excerpts, current, incoming],
  );
  const find = useConflictFind(
    searched,
    root,
    pane,
    rows,
    blocks.chooseAt,
    document.whole,
  );
  const locked = !writable || actions.busy || edits.running;
  const disabled = locked || draft !== undefined;
  const undoable = stepsAt(progress, revision);
  const lastUndo = undoable.at(-1)?.undo;
  const kept = keptAt(progress, revision);
  const undo = async () => {
    const previous = undoable.at(-1);
    if (previous === undefined || disabled) return;
    goOnAfter(previous.undo.line);
    const restored = await edits.apply(revision, previous.undo);
    if (restored)
      conflicts.progress.record(
        input.path,
        restored,
        editExcerpts(excerpts, previous.undo),
        () => ({ steps: undoable.slice(0, -1), kept: previous.kept }),
      );
  };
  const change = async (from: string, changed: TextEdit) => {
    const { edit, undo } = changed;
    if (!writable || actions.busy) return false;
    actions.cancel();
    const { scrollTop = 0, clientHeight = 0 } = pane.current ?? {};
    const at = editedExcerpt(excerpts, edit);
    edited.current = {
      line: excerpts[at]?.line ?? 1,
      from: scrollTop - (rows.measurementsCache[at]?.start ?? 0),
    };
    setReached(scrollTop === 0 ? 0 : scrollTop + clientHeight);
    const applied = await edits.apply(from, edit);
    if (applied === null) return false;
    if (applied === undefined) {
      setFailures((count) => count + 1);
      return false;
    }
    conflicts.progress.record(
      input.path,
      applied,
      editExcerpts(excerpts, edit),
      (past) => {
        const kept = keptAt(past, from);
        return {
          steps: [...stepsAt(past, from), { undo, kept }],
          kept: keptAfter(kept, changed),
        };
      },
    );
    blocks.resolved();
    return true;
  };
  const edited = useRef<{ readonly line: number; readonly from: number }>(
    undefined,
  );
  const keepPlace = useEffectEvent(() => {
    const place = edited.current;
    edited.current = undefined;
    if (place !== undefined)
      rows.scrollToOffset(place.from + 20 * (place.line - 1));
  });
  useLayoutEffect(() => {
    if (document.whole) keepPlace();
  }, [document.whole]);
  const closeEditor = () => conflicts.progress.setDraft(input.path, undefined);
  const save = async (edited: TextEdit | null) => {
    if (edited === null || (await change(revision, edited))) closeEditor();
  };
  const keptFrom = useRef<{
    readonly revision: string;
    readonly focused: Element | null;
    readonly undone: number | undefined;
  }>(undefined);
  const goOnAfter = (undone?: number) => {
    keptFrom.current = {
      revision,
      focused: window.document.activeElement,
      undone,
    };
  };
  const markResolved = useRef<HTMLButtonElement>(null);
  const previousButton = useRef<HTMLButtonElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const { ahead } = blocks;
  const arriveWhenSeen = useEffectEvent(() => {
    const button = keepButton(pane.current, "both");
    if (
      ahead &&
      blocks.active?.position === blocks.count - 1 &&
      button !== undefined &&
      pane.current !== null &&
      isSeen(button, pane.current, "both")
    )
      blocks.arrive();
  });
  useEffect(() => {
    if (ahead) arriveWhenSeen();
  }, [ahead]);
  const keep = (side: keyof typeof shownSides) => {
    const button = keepButton(pane.current, side);
    if (disabled) return;
    if (button === undefined || pane.current === null) return blocks.show();
    if (!isSeen(button, pane.current, side))
      return showSide(button, pane.current, side);
    goOnAfter();
    button.click();
  };
  const showNextBlock = useEffectEvent(() => {
    if (blocks.count === 0) markResolved.current?.focus();
    else if (!blocks.move(1, true)) blocks.last(true);
  });
  const showBlock = useEffectEvent(blocks.goTo);
  const canMove = (direction: 1 | -1) =>
    blocks.next(direction) !== undefined ||
    conflicts.beside(input.path, direction) !== undefined;
  const move = (direction: 1 | -1, focus = false) => {
    if (!blocks.move(direction, focus))
      conflicts.visit(input.path, direction, focus);
  };
  const enter = useEffectEvent(() => {
    const visit = conflicts.arrive(input.path);
    if (visit === undefined) return;
    if (visit.direction === 1) blocks.first(visit.focus);
    else blocks.last(visit.focus);
    if (!visit.focus)
      (visit.direction === 1 ? nextButton : previousButton).current?.focus();
  });
  useEffect(() => enter(), []);
  useEffect(() => {
    if (disabled || keptFrom.current === undefined) return;
    const { revision: before, focused, undone } = keptFrom.current;
    keptFrom.current = undefined;
    const active = window.document.activeElement;
    const left = focusWasLost() || active === root.current;
    if (before === revision) return;
    if (undone !== undefined) showBlock(undone, left);
    else if (left || active === focused) showNextBlock();
  }, [disabled, revision]);
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.repeat && event.key === "Enter" && keepPressed(event)) {
      event.preventDefault();
      return;
    }
    const key = keyAction(event);
    const { target } = event;
    const inside = target instanceof Node && root.current?.contains(target);
    const element = target instanceof Element ? target : null;
    const inPane =
      element?.closest("[data-diff-pane]")?.contains(root.current) === true;
    const beside = inPane || target === window.document.body;
    const row = element?.closest<HTMLElement>("[data-file-row]");
    const onFile = inPane && row?.dataset.fileRow === input.path;
    const reaches =
      typeof key === "number"
        ? beside
        : key === "undo"
          ? beside && undoable.length > 0
          : onFile;
    if (
      key === null ||
      event.defaultPrevented ||
      isTyping(target) ||
      isInPopup(target) ||
      !isReachable(root.current) ||
      !(inside || reaches)
    )
      return;
    event.preventDefault();
    if (event.isComposing || (event.repeat && typeof key === "string")) return;
    if (key === "undo") void undo();
    else if (typeof key === "string") keep(key);
    else move(key, true);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
  useEffect(() => {
    const inMenu = window.document.activeElement?.closest('[role="menu"]');
    if (!inMenu && focusWasLost()) root.current?.focus({ preventScroll: true });
  });
  const edit = (excerpt: ConflictExcerpt) => {
    const { text, line } = excerpt;
    const twins = excerpts.filter((other) => other.text === text);
    conflicts.progress.setDraft(input.path, {
      original: text,
      twin: twins.indexOf(excerpt),
      twins: twins.length,
      line,
      text,
    });
  };
  return (
    <section
      ref={root}
      tabIndex={-1}
      className="@container flex h-full min-h-0 min-w-0 flex-col bg-repository outline-none"
      aria-label="Conflict"
      data-findable
    >
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 @max-2xl:gap-0.5 border-border border-b px-2 @2xl:pr-4.5">
        <FileHeading
          className="min-w-0 px-1"
          path={input.path}
          menu={fileMenu}
        />
        {canMove(-1) || canMove(1) ? (
          <>
            <Button
              ref={previousButton}
              variant="ghost"
              size="icon-xs"
              aria-label={`Previous conflict${blocks.next(-1) === undefined && canMove(-1) ? ", in the previous file" : ""}`}
              aria-keyshortcuts={shortcutAria("previous")}
              disabled={!canMove(-1)}
              onClick={() => move(-1)}
            >
              {blocks.next(-1) === undefined && canMove(-1) ? (
                <IconChevronsUp aria-hidden="true" className="size-3.5" />
              ) : (
                <IconChevronUp aria-hidden="true" className="size-3.5" />
              )}
            </Button>
            {total < 2 ? null : (
              <span
                aria-hidden="true"
                className="min-w-8 text-center whitespace-nowrap @2xl:min-w-20 text-meta tabular-nums text-muted-foreground"
              >
                {blocks.active === undefined ? null : blocks.count === 1 ? (
                  "1 left"
                ) : (
                  <>
                    <span className="hidden @2xl:inline">Conflict </span>
                    {`${blocks.active.position + 1}/${blocks.count}`}
                  </>
                )}
              </span>
            )}
            <Button
              ref={nextButton}
              variant="ghost"
              size="icon-xs"
              aria-label={`Next conflict${blocks.next(1) === undefined && canMove(1) ? ", in the next file" : ""}`}
              aria-keyshortcuts={shortcutAria("next")}
              disabled={!canMove(1)}
              onClick={() => move(1)}
            >
              {blocks.next(1) === undefined && canMove(1) ? (
                <IconChevronsDown aria-hidden="true" className="size-3.5" />
              ) : (
                <IconChevronDown aria-hidden="true" className="size-3.5" />
              )}
            </Button>
          </>
        ) : null}
        <span
          className={cn(
            "px-1 text-meta whitespace-nowrap text-muted-foreground tabular-nums @max-2xl:sr-only",
            document.file.openRegions > 0 && "sr-only",
          )}
        >
          {total - document.file.openRegions} of {total} resolved
        </span>
        {blocks.active === undefined ? null : (
          <span aria-atomic="true" aria-live="polite" className="sr-only">
            {`Conflict ${blocks.active.position + 1} of ${blocks.count}, line ${blocks.active.line.toLocaleString()}`}
          </span>
        )}
        {lastUndo === undefined ? null : (
          <Button
            variant="ghost"
            size="xs"
            aria-keyshortcuts={shortcutAria("undo")}
            aria-label={`Undo ${editedLines(lastUndo)}`}
            disabled={disabled}
            onClick={() => void undo()}
          >
            Undo
            <span className="@max-[38rem]:hidden">{editedLines(lastUndo)}</span>
          </Button>
        )}
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1 @max-2xl:gap-0.5">
          {find.bar}
          <FilesPaneToggle />
          {actions.confirming === input.path ? (
            <Confirmation
              title="Conflict markers remain"
              action="Mark resolved anyway"
              busy={actions.busy}
              disabled={disabled}
              onCancel={() => {
                flushSync(actions.cancel);
                markResolved.current?.focus();
              }}
              onConfirm={() => void actions.resolve(input.path, true)}
              className="flex-nowrap"
            />
          ) : (
            <WholeFileMenu
              file={document.file}
              sides={conflicts.sides}
              disabled={disabled}
              onChoose={(choice) => actions.choose([input.path], choice)}
            >
              <Button
                ref={markResolved}
                size="xs"
                variant={document.file.openRegions > 0 ? "ghost" : "default"}
                disabled={disabled}
                onClick={() => void actions.resolve(input.path, false)}
              >
                {document.file.openRegions > 0
                  ? "Mark resolved…"
                  : "Mark resolved"}
              </Button>
            </WholeFileMenu>
          )}
          <ExpandToggle />
        </div>
      </div>
      <section
        ref={pane}
        aria-label="Working file"
        onClickCapture={(event) => {
          const pressed = keepPressed(event.nativeEvent);
          if (event.detail !== 0 || disabled || pressed === undefined) return;
          const { button, side } = pressed;
          if (
            pane.current !== null &&
            button.closest("[data-active-block]") !== null &&
            !isSeen(button, pane.current, side)
          ) {
            event.stopPropagation();
            showSide(button, pane.current, side);
          } else goOnAfter();
        }}
        className="min-h-0 flex-1 overflow-auto"
        style={diffsStyle}
      >
        {draft !== undefined && editing === undefined ? (
          <ExcerptEditor
            draft={draft}
            excerpt={undefined}
            disabled={locked}
            onChange={(text) =>
              conflicts.progress.setDraft(input.path, { ...draft, text })
            }
            onCancel={closeEditor}
            onSave={save}
          />
        ) : null}
        <div
          className="relative"
          style={{ height: rows.getTotalSize(), minHeight: reached }}
        >
          {rows.getVirtualItems().map((item) => {
            const excerpt = excerpts[item.index];
            if (excerpt === undefined) return null;
            return (
              <div
                key={`${failures}:${excerptKey(item.index)}`}
                data-index={item.index}
                ref={rows.measureElement}
                className="absolute inset-x-0 top-0"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                {draft !== undefined && item.index === editing ? (
                  <ExcerptEditor
                    draft={draft}
                    excerpt={excerpt}
                    kept={kept}
                    disabled={locked}
                    onChange={(text) =>
                      conflicts.progress.setDraft(input.path, {
                        ...draft,
                        text,
                      })
                    }
                    onCancel={closeEditor}
                    onSave={save}
                  />
                ) : (
                  <ExcerptBlocks
                    id={excerptKey(item.index)}
                    path={input.path}
                    excerpt={excerpt}
                    kept={kept}
                    current={current}
                    incoming={incoming}
                    blocks={blocks.within(item.index)}
                    editable={!disabled}
                    keepable={writable && draft === undefined}
                    busy={disabled}
                    onEdit={() => edit(excerpt)}
                    onResolve={(edit) => {
                      if (!disabled) void change(revision, edit);
                    }}
                    onShown={() => {
                      find.onShown();
                      arriveWhenSeen();
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>
    </section>
  );
}

function editedLines({ line, count }: ConflictEdit) {
  return count < 2
    ? `line ${line.toLocaleString()}`
    : `lines ${line.toLocaleString()}–${(line + count - 1).toLocaleString()}`;
}

function stepsAt(progress: MergeProgress | undefined, revision: string) {
  return progress?.revision === revision ? progress.steps : [];
}

function keptAt(progress: MergeProgress | undefined, revision: string) {
  return progress?.revision === revision ? progress.kept : [];
}

function draftedExcerpt(
  excerpts: readonly ConflictExcerpt[],
  { original, twin, twins }: ConflictDraft,
) {
  const same = excerpts.flatMap(({ text }, index) =>
    text === original ? [index] : [],
  );
  return same.length === twins ? same[twin] : undefined;
}

function excerptKeys(excerpts: readonly ConflictExcerpt[]) {
  const seen = new Map<string, number>();
  return excerpts.map(({ text }) => {
    const hash = textHash(text);
    const count = seen.get(hash) ?? 0;
    seen.set(hash, count + 1);
    return `${count}:${hash}`;
  });
}

function textHash(text: string) {
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first =
    Math.imul(first ^ (first >>> 16), 2246822507) ^
    Math.imul(second ^ (second >>> 13), 3266489909);
  second =
    Math.imul(second ^ (second >>> 16), 2246822507) ^
    Math.imul(first ^ (first >>> 13), 3266489909);
  return (2 ** 32 * (0x1fffff & second) + (first >>> 0)).toString(36);
}

function excerptHeight(excerpt: ConflictExcerpt | undefined) {
  if (excerpt === undefined) return 252;
  const conflicts = excerpt.text.match(/^<{7}(?=\s|$)/gm)?.length ?? 0;
  return 16 + 36 * conflicts + linesHeight(excerpt);
}

function keyAction(event: KeyboardEvent) {
  if (isShortcut("previous", event)) return -1;
  if (isShortcut("next", event)) return 1;
  if (isShortcut("undoConflict", event)) return "undo";
  if (isShortcut("keepCurrent", event)) return "current";
  if (isShortcut("keepIncoming", event)) return "incoming";
  if (isShortcut("keepBoth", event)) return "both";
  return null;
}

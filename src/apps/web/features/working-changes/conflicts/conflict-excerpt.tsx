import {
  type MergeConflictRegion,
  type MergeConflictResolution,
  File as ResolvedFile,
  UnresolvedFile,
} from "@pierre/diffs";
import { useWorkerPool } from "@pierre/diffs/react";
import {
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import type { ConflictExcerpt } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  diffSurfaceCSS,
  diffThemes,
  hangWrappedLines,
  isLongChange,
  isShortChange,
} from "#web/features/file-diff/diff-content.tsx";
import { findCSS, textRange } from "#web/features/file-diff/diff-find.tsx";
import {
  isShortcut,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useTheme } from "#web/features/theme/theme.ts";
import { actionsWithin } from "#web/features/working-changes/components/hunk-actions.tsx";
import type { ShownBlocks } from "#web/features/working-changes/conflicts/use-conflict-blocks.ts";
import {
  handEdit,
  resolutionEdit,
  type TextEdit,
} from "#web/features/working-changes/conflicts/use-conflict-edits.ts";
import type {
  ConflictDraft,
  KeptLines,
} from "#web/features/working-changes/conflicts/use-merge-progress.ts";
import { cn } from "#web/lib/utils.ts";

const conflictCSS = `${diffSurfaceCSS} ${findCSS}
  [data-gutter] { counter-reset: line var(--lines-before); }
  [data-gutter-buffer^="merge-conflict-marker"], [data-column-number] { counter-increment: line; padding-inline: calc(1ch - 3px) calc(1ch + 3px); color: var(--muted-foreground); text-align: right; }
  [data-gutter-buffer^="merge-conflict-marker"]::before, [data-column-number]::before { content: counter(line); }
  [data-line-number-content] { display: none; }
  [data-merge-conflict-actions], [data-gutter-buffer="merge-conflict-action"] { background: var(--hover); }
  [data-merge-conflict-actions][data-active-block] { background: var(--selected); }
  [data-merge-conflict^="marker"], [data-merge-conflict^="marker"] span { color: var(--muted-foreground); }
  [data-merge-conflict="marker-separator"], [data-gutter-buffer="merge-conflict-marker-separator"] { background: var(--repository); }
  [data-merge-conflict="marker-start"], [data-gutter-buffer="merge-conflict-marker-start"] { background: light-dark(color-mix(in srgb, #dff3e4 45%, var(--repository)), color-mix(in srgb, var(--success) 7%, var(--repository))); }
  [data-merge-conflict="marker-end"], [data-gutter-buffer="merge-conflict-marker-end"] { background: light-dark(color-mix(in srgb, #dbeafe 45%, var(--repository)), color-mix(in srgb, var(--info) 7%, var(--repository))); }
  [data-merge-conflict="current"] { background: light-dark(#dff3e4, color-mix(in srgb, var(--success) 16%, var(--repository))); }
  [data-merge-conflict="incoming"] { background: light-dark(#dbeafe, color-mix(in srgb, var(--info) 16%, var(--repository))); }
  [data-kept="current"] { box-shadow: inset -2px 0 light-dark(#15803d, var(--success)); }
  [data-kept="incoming"] { background-image: linear-gradient(light-dark(#0284c7, var(--info)) 60%, transparent 60%); background-position: right top; background-size: 2px 5px; background-repeat: repeat-y; }
  [data-kept-turn] { clip-path: inset(2px 0 0); }
  [data-gutter] [data-active-line] { background: var(--selected); color: var(--foreground); }
  [data-merge-conflict="marker-start"]::after, [data-merge-conflict="marker-end"]::after { content: none; }
  [data-merge-conflict-actions-content] { min-height: 36px; gap: 6px; }
  [data-merge-conflict-action-separator] { display: none; }
  [data-merge-conflict-action] { min-width: 0; height: 24px; padding: 0 8px; overflow: hidden; border: 1px solid var(--input); border-radius: 6px; background: var(--card); color: var(--foreground); font: 500 12px/22px var(--font-sans); text-overflow: ellipsis; white-space: nowrap; cursor: default; }
  [data-merge-conflict-action]:disabled { opacity: 0.5; pointer-events: none; }
  [data-merge-conflict-action][aria-disabled] { opacity: 0.5; transition: opacity 0s 150ms; }
  [data-merge-conflict-action]:hover { background: light-dark(var(--hover), var(--accent)); color: var(--foreground); text-decoration: none; }
  [data-merge-conflict-action]:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
  [data-merge-conflict-action="current"] { border-color: light-dark(color-mix(in srgb, var(--success) 70%, var(--repository)), color-mix(in srgb, var(--success) 55%, var(--repository))); color: var(--success); }
  [data-merge-conflict-action="incoming"] { border-color: light-dark(color-mix(in srgb, var(--info) 70%, var(--repository)), color-mix(in srgb, var(--info) 55%, var(--repository))); color: var(--info); }
  [data-merge-conflict-action="current"]:hover { background: light-dark(#dff3e4, color-mix(in srgb, var(--success) 16%, var(--repository))); color: var(--success); }
  [data-merge-conflict-action="incoming"]:hover { background: light-dark(#dbeafe, color-mix(in srgb, var(--info) 16%, var(--repository))); color: var(--info); }
  [data-merge-conflict-action="both"] { flex: none; border-color: light-dark(var(--field-border), #686868); }
  [data-active-block] [data-merge-conflict-action="current"] { border-color: light-dark(color-mix(in srgb, var(--success) 80%, var(--repository)), color-mix(in srgb, var(--success) 72%, var(--repository))); }
  [data-active-block] [data-merge-conflict-action="incoming"] { border-color: light-dark(color-mix(in srgb, var(--info) 80%, var(--repository)), color-mix(in srgb, var(--info) 72%, var(--repository))); }
  [data-active-block] [data-merge-conflict-action="both"] { border-color: light-dark(#787878, #818181); }
  [data-dropped] { opacity: 0.35; }
  ::highlight(conflict-current-long) { background-color: light-dark(#92d1a3, color-mix(in srgb, var(--success) 18%, transparent)); }
  ::highlight(conflict-incoming-long) { background-color: light-dark(#a9cffa, color-mix(in srgb, var(--info) 18%, transparent)); }
  ::highlight(conflict-current-short) { background-color: light-dark(#126f35, var(--success)); color: light-dark(#ffffff, #0c0c0c); }
  ::highlight(conflict-incoming-short) { background-color: light-dark(#075985, var(--info)); color: light-dark(#ffffff, #0c0c0c); }
  ::highlight(conflict-current) { background-color: light-dark(#92d1a3, color-mix(in srgb, var(--success) 18%, transparent)); text-decoration: underline 1px color-mix(in srgb, light-dark(#126f35, var(--success)) 45%, transparent); }
  ::highlight(conflict-incoming) { background-color: light-dark(#a9cffa, color-mix(in srgb, var(--info) 18%, transparent)); text-decoration: underline 1px color-mix(in srgb, light-dark(#0369a1, var(--info)) 45%, transparent); }`;
const numberedRows =
  '[data-gutter-buffer^="merge-conflict-marker"], [data-column-number]';
const actionsRow = "[data-merge-conflict-actions]";

export function namedMarkers(text: string, current: string, incoming: string) {
  return text.replace(
    /^(<{7}|>{7})(?=\s|$)[^\r\n]*/gm,
    (_line, marker: string) =>
      `${marker} ${marker.startsWith("<") ? current : incoming}`,
  );
}

function latestKept(first: number, count: number, kept: readonly KeptLines[]) {
  return kept.findLast(({ line }) => line >= first && line < first + count);
}

export function linesHeight({ text }: ConflictExcerpt) {
  return 20 * text.replace(/\r?\n$/, "").split("\n").length;
}

export function ExcerptBlocks({
  id,
  path,
  excerpt,
  kept,
  current,
  incoming,
  blocks: shown,
  editable,
  keepable,
  busy,
  onEdit,
  onResolve,
  onShown,
}: {
  readonly id: string;
  readonly path: string;
  readonly excerpt: ConflictExcerpt;
  readonly kept: readonly KeptLines[];
  readonly current: string;
  readonly incoming: string;
  readonly blocks: ShownBlocks;
  readonly editable: boolean;
  readonly keepable: boolean;
  readonly busy: boolean;
  readonly onEdit: () => void;
  readonly onResolve: (edit: TextEdit) => void;
  readonly onShown: () => void;
}) {
  const pool = useWorkerPool();
  const theme = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const [edit, setEdit] = useState({ fits: true, near: true, top: 0 });
  const place = useEffectEvent(() => {
    const element = container.current;
    const button = editButton.current;
    if (element === null || button === null) return;
    const pane = element.getBoundingClientRect();
    const spots = editSpots.flatMap((index) => {
      const line = lineElement(element, index);
      if (line == null) return [];
      const text = document.createRange();
      text.selectNodeContents(line);
      const { right, height } = text.getBoundingClientRect();
      const end = height <= 20 ? right + button.offsetWidth + 24 : Infinity;
      return [{ end, top: line.getBoundingClientRect().top - pane.top }];
    });
    const spot = spots.find(({ end }) => end <= pane.right) ?? spots.at(-1);
    if (spot === undefined) return;
    const { end, top } = spot;
    const fits = end <= pane.right;
    const near = !fits || end <= pane.left + 16 * actionsWithin;
    setEdit((before) =>
      before.fits === fits && before.near === near && before.top === top
        ? before
        : { fits, near, top },
    );
  });
  useEffect(() => {
    if (container.current === null) return;
    const observer = new ResizeObserver(() => place());
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const act = useEffectEvent(
    (conflict: MergeConflictRegion, resolution: MergeConflictResolution) =>
      onResolve(resolutionEdit(excerpt, conflict, resolution)),
  );
  const mark = useEffectEvent(() => {
    markKept(container.current, excerpt.line, kept);
    const active = markBlocks(container.current, shown, {
      current,
      incoming,
      both: "both",
    });
    allowKeeping(container.current, keepable, busy);
    if (active !== undefined) shown.reached(active);
    changedWords.current.clear();
    changedWords.current = markChangedWords(container.current);
    const file =
      container.current?.querySelector<HTMLElement>("diffs-container");
    if (file) hangWrappedLines(file);
    place();
    onShown();
  });
  const changedWords = useRef({ clear: () => {} });
  useEffect(() => () => changedWords.current.clear(), []);
  const choose = useEffectEvent((event: Event) => {
    const block = event
      .composedPath()
      .find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement && target.dataset.block !== undefined,
      )?.dataset.block;
    if (block !== undefined) shown.choose(Number(block));
  });
  const resolved = shown.blocks.length === 0;
  const text = resolved
    ? excerpt.text.replace(/\r?\n$/, "")
    : namedMarkers(excerpt.text, current, incoming);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const chosen = (event: Event) => choose(event);
    element.addEventListener("focusin", chosen);
    element.addEventListener("pointerdown", chosen);
    element.addEventListener("pointerover", previewKeep);
    element.addEventListener("pointerout", previewKeep);
    element.addEventListener("keyup", previewKeep);
    element.addEventListener("focusout", previewKeep);
    return () => {
      element.removeEventListener("pointerover", previewKeep);
      element.removeEventListener("pointerout", previewKeep);
      element.removeEventListener("keyup", previewKeep);
      element.removeEventListener("focusout", previewKeep);
      element.removeEventListener("focusin", chosen);
      element.removeEventListener("pointerdown", chosen);
    };
  }, []);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const options = {
      theme: diffThemes,
      themeType: theme,
      unsafeCSS: conflictCSS,
      overflow: "wrap",
      disableFileHeader: true,
    } as const;
    const file = resolved
      ? new ResolvedFile(
          {
            ...options,
            onPostRender: (_container, _instance, phase) => {
              if (phase !== "unmount") mark();
            },
          },
          pool,
        )
      : new UnresolvedFile(
          {
            ...options,
            maxContextLines: Number.POSITIVE_INFINITY,
            onMergeConflictAction: ({ resolution, conflict }) =>
              act(conflict, resolution),
            onPostRender: (_container, _instance, phase) => {
              if (phase !== "unmount") mark();
            },
          },
          pool,
        );
    file.render({
      file: {
        name: path,
        contents: text,
        cacheKey: `${id}:${current}:${incoming}:${path}`,
      },
      containerWrapper: element,
    });
    return () => file.cleanUp();
  }, [id, text, path, current, incoming, resolved, pool, theme]);

  const { active, request } = shown;
  const firstLine = excerpt.line;
  useEffect(() => {
    if (request >= 0 && firstLine > 0 && (active !== undefined || kept)) mark();
  }, [active, request, firstLine, kept]);
  useEffect(
    () => allowKeeping(container.current, keepable, busy),
    [keepable, busy],
  );

  const lines = linesHeight(excerpt) / 20;
  const latest = latestKept(excerpt.line, lines, kept);
  const spans =
    shown.blocks.length > 1 ||
    (shown.blocks.length === 1 && latest !== undefined);
  const editSpots = [
    ...kept
      .map(({ line }) => line - excerpt.line)
      .filter((index) => index >= 0 && index < lines)
      .reverse(),
    ...(spans || latest === undefined ? [0] : []),
  ];
  const editLabel = spans
    ? `Edit lines ${excerpt.line}–${excerpt.line + lines - 1}`
    : "Edit";
  return (
    <div className={cn("relative font-mono text-meta", !edit.fits && "pt-5")}>
      <div
        className="absolute z-10 flex h-5 items-center"
        style={{
          top: edit.fits ? edit.top : 4,
          right: edit.near
            ? `max(0.75rem, calc(100% - ${actionsWithin}rem))`
            : "0.75rem",
        }}
      >
        <Button
          ref={editButton}
          className="h-5 rounded-[4px] border-field-border font-sans shadow-none! sm:h-5"
          size="xs"
          variant="outline"
          aria-label={
            editLabel === "Edit"
              ? `Edit from line ${excerpt.line.toLocaleString()}`
              : undefined
          }
          disabled={!editable}
          onClick={onEdit}
        >
          {editLabel}
        </Button>
      </div>
      <div
        ref={container}
        style={
          {
            "--lines-before": excerpt.line - 1,
            minHeight: linesHeight(excerpt),
          } as CSSProperties
        }
      />
    </div>
  );
}

export function ExcerptEditor({
  draft,
  excerpt,
  kept = noKept,
  disabled,
  onChange,
  onCancel,
  onSave,
}: {
  readonly draft: ConflictDraft;
  readonly excerpt: ConflictExcerpt | undefined;
  readonly kept?: readonly KeptLines[];
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
  readonly onCancel: () => void;
  readonly onSave: (edit: TextEdit | null) => void;
}) {
  const text = draft.text.replaceAll("\r\n", "\n");
  const field = useRef<HTMLTextAreaElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const focusKept = useEffectEvent(() => {
    const at = excerpt === undefined ? 0 : keptOffset(excerpt.line, text, kept);
    field.current?.setSelectionRange(at, at);
    field.current?.focus();
  });
  useEffect(() => focusKept(), []);
  const unchanged = draft.text === draft.original;
  const save = () => {
    if (excerpt !== undefined && !disabled) onSave(handEdit(excerpt, text));
  };
  return (
    <>
      <div className="flex min-h-7 items-center gap-1 border-border border-b bg-muted/40 pr-2 pl-3">
        <p
          className="flex-1 font-mono text-muted-foreground text-meta"
          role={excerpt === undefined ? "alert" : undefined}
        >
          {excerpt === undefined
            ? "These lines changed."
            : `Line ${excerpt.line.toLocaleString()}`}
        </p>
        <Button ref={cancelButton} size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          ref={saveButton}
          size="xs"
          aria-keyshortcuts={shortcutAria("submit")}
          disabled={disabled || excerpt === undefined}
          onClick={save}
        >
          Save
        </Button>
      </div>
      <textarea
        ref={field}
        aria-label="Conflict text"
        className="field-sizing-content block min-h-24 w-full resize-none overflow-x-auto bg-field px-3 py-1 font-mono text-foreground text-meta leading-5 whitespace-pre outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        readOnly={disabled}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && unchanged) onCancel();
          else if (event.key === "Escape")
            (excerpt === undefined
              ? cancelButton
              : saveButton
            ).current?.focus();
          else if (isShortcut("submit", event)) save();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
    </>
  );
}

const noKept: readonly KeptLines[] = [];

function keptOffset(line: number, text: string, kept: readonly KeptLines[]) {
  const rows = text.split("\n");
  const latest = latestKept(line, rows.length, kept);
  if (latest === undefined) return 0;
  const first =
    kept.find(
      ({ line, count, side }) =>
        side === "current" &&
        latest.side === "incoming" &&
        line + count === latest.line,
    ) ?? latest;
  const above = rows.slice(0, first.line - line);
  return above.reduce((offset, row) => offset + row.length + 1, 0);
}

function previewKeep(event: Event) {
  const tabbed = event instanceof KeyboardEvent;
  if (tabbed && event.key !== "Tab") return;
  const button = event
    .composedPath()
    .find(
      (target): target is HTMLElement =>
        target instanceof HTMLElement &&
        target.dataset.mergeConflictAction !== undefined,
    );
  const row = button?.closest<HTMLElement>(actionsRow);
  if (button === undefined || row == null) return;
  const side = button.dataset.mergeConflictAction;
  for (const line of row.parentElement?.querySelectorAll<HTMLElement>(
    "[data-merge-conflict][data-block]",
  ) ?? []) {
    const type = line.dataset.mergeConflict ?? "";
    line.toggleAttribute(
      "data-dropped",
      (tabbed || event.type === "pointerover") &&
        line.dataset.block === row.dataset.block &&
        type !== side &&
        (side !== "both" || type.startsWith("marker")),
    );
  }
}

function markChangedWords(container: HTMLElement | null) {
  const lines = (block: string, side: string) => [
    ...(container
      ?.querySelector("diffs-container")
      ?.shadowRoot?.querySelectorAll<HTMLElement>(
        `[data-block="${block}"][data-merge-conflict="${side}"]`,
      ) ?? []),
  ];
  const rows =
    container
      ?.querySelector("diffs-container")
      ?.shadowRoot?.querySelectorAll<HTMLElement>(actionsRow) ?? [];
  const marked: (readonly [string, Range])[] = [];
  for (const { dataset } of rows) {
    const current = lines(dataset.block ?? "", "current");
    const incoming = lines(dataset.block ?? "", "incoming");
    if (current.length !== incoming.length) continue;
    for (const [index, line] of current.entries()) {
      const other = incoming[index];
      const changed =
        other && changedPart(line.textContent ?? "", other.textContent ?? "");
      if (!changed) continue;
      const ranges = {
        "conflict-current": textRange(line, changed.start, changed.end),
        "conflict-incoming": textRange(other, changed.start, changed.otherEnd),
      };
      for (const [name, range] of Object.entries(ranges))
        if (range !== undefined)
          marked.push([`${name}${changeLength(range.toString())}`, range]);
    }
  }
  for (const [name, range] of marked) wordHighlight(name).add(range);
  return {
    clear: () => {
      for (const [name, range] of marked) wordHighlight(name).delete(range);
    },
  };
}

function changeLength(text: string) {
  if (isShortChange(text)) return "-short";
  return isLongChange(text) ? "-long" : "";
}

function wordHighlight(name: string) {
  const known = CSS.highlights.get(name);
  if (known !== undefined) return known;
  const highlight = new Highlight();
  highlight.priority = -1;
  CSS.highlights.set(name, highlight);
  return highlight;
}

export function changedPart(text: string, other: string) {
  const words = text.match(/\w+|\s+|[^\w\s]/g) ?? [];
  const others = other.match(/\w+|\s+|[^\w\s]/g) ?? [];
  const shorter = Math.min(words.length, others.length);
  let first = 0;
  while (first < shorter && words[first] === others[first]) first++;
  let last = 0;
  while (
    last < shorter - first &&
    words[words.length - 1 - last] === others[others.length - 1 - last]
  )
    last++;
  const shared = words.slice(0, first).join("");
  const after = words.slice(words.length - last).join("").length;
  if (text === other || (shared.trim() === "" && after === 0)) return undefined;
  return {
    start: shared.length,
    end: text.length - after,
    otherEnd: other.length - after,
  };
}

function lineElement(container: HTMLElement, index: number) {
  const number = container
    .querySelector("diffs-container")
    ?.shadowRoot?.querySelectorAll<HTMLElement>(numberedRows)[index];
  const gutter = number?.parentElement;
  if (number === undefined || gutter == null) return undefined;
  const at = [...gutter.children].indexOf(number);
  return gutter.nextElementSibling?.children[at];
}

function markKept(
  container: HTMLElement | null,
  first: number,
  kept: readonly KeptLines[],
) {
  const rows =
    container
      ?.querySelector("diffs-container")
      ?.shadowRoot?.querySelectorAll<HTMLElement>(numberedRows) ?? [];
  let above: string | undefined;
  for (const [index, row] of [...rows].entries()) {
    const line = first + index;
    const side = kept.find(
      (range) => line >= range.line && line < range.line + range.count,
    )?.side;
    if (side === undefined) delete row.dataset.kept;
    else row.dataset.kept = side;
    row.toggleAttribute(
      "data-kept-turn",
      side !== undefined && above !== undefined && side !== above,
    );
    above = side;
  }
}

function allowKeeping(
  container: HTMLElement | null,
  keepable: boolean,
  busy: boolean,
) {
  for (const button of container
    ?.querySelector("diffs-container")
    ?.shadowRoot?.querySelectorAll<HTMLButtonElement>(`${actionsRow} button`) ??
    []) {
    button.disabled = !keepable;
    button.ariaDisabled = busy ? "true" : null;
  }
}

function markBlocks(
  container: HTMLElement | null,
  { blocks, active }: ShownBlocks,
  names: Readonly<Record<string, string>>,
) {
  const rows = [
    ...(container
      ?.querySelector("diffs-container")
      ?.shadowRoot?.querySelectorAll<HTMLElement>(actionsRow) ?? []),
  ];
  let found: HTMLElement | undefined;
  for (const [index, row] of rows.entries()) {
    const block = blocks[index];
    if (block === undefined) continue;
    const isActive = block.position === active;
    if (isActive) found = row;
    const lines = [...(row.parentElement?.children ?? [])];
    const numbers = row.parentElement?.previousElementSibling?.children;
    for (const button of row.querySelectorAll("button")) {
      button.textContent = `Keep ${names[button.dataset.mergeConflictAction ?? ""]}`;
      button.ariaLabel = `${button.textContent}, line ${block.line.toLocaleString()}`;
    }
    for (
      let element: Element | null = row;
      element instanceof HTMLElement;
      element =
        element.dataset.mergeConflict === "marker-end"
          ? null
          : element.nextElementSibling
    ) {
      element.dataset.block = String(block.position);
      element.toggleAttribute("data-active-block", isActive);
      numbers
        ?.item(lines.indexOf(element))
        ?.toggleAttribute("data-active-line", isActive);
    }
  }
  return found;
}

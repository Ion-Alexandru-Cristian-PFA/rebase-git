import {
  type MergeConflictRegion,
  type MergeConflictResolution,
  File as ResolvedFile,
  UnresolvedFile,
} from "@pierre/diffs";
import { useWorkerPool } from "@pierre/diffs/react";
import { useEffect, useEffectEvent, useRef } from "react";
import type { ConflictExcerpt } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  diffSurfaceCSS,
  diffThemes,
} from "#web/features/file-diff/diff-content.tsx";
import {
  isShortcut,
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useTheme } from "#web/features/theme/theme.ts";
import type { ShownBlocks } from "#web/features/working-changes/conflicts/use-conflict-blocks.ts";
import {
  handEdit,
  resolutionEdit,
  type TextEdit,
} from "#web/features/working-changes/conflicts/use-conflict-edits.ts";
import type { ConflictDraft } from "#web/features/working-changes/conflicts/use-merge-progress.ts";

const conflictCSS = `${diffSurfaceCSS}
  [data-active-block] { box-shadow: inset 3px 0 var(--primary); }
  [data-merge-conflict="marker-start"]::after, [data-merge-conflict="marker-end"]::after { content: none; }
  [data-file] [data-line] { padding-left: calc(1ch + 6px); }
  [data-merge-conflict-action] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  [data-merge-conflict-action="both"], [data-merge-conflict-action-separator] { flex: none; }`;
const actionsRow = "[data-merge-conflict-actions]";

export function ExcerptBlocks({
  id,
  path,
  excerpt,
  current,
  incoming,
  blocks: shown,
  editable,
  onEdit,
  onResolve,
}: {
  readonly id: string;
  readonly path: string;
  readonly excerpt: ConflictExcerpt;
  readonly current: string;
  readonly incoming: string;
  readonly blocks: ShownBlocks;
  readonly editable: boolean;
  readonly onEdit: () => void;
  readonly onResolve: (edit: TextEdit) => void;
}) {
  const pool = useWorkerPool();
  const theme = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const act = useEffectEvent(
    (conflict: MergeConflictRegion, resolution: MergeConflictResolution) =>
      onResolve(resolutionEdit(excerpt, conflict, resolution)),
  );
  const mark = useEffectEvent(() => {
    const active = markBlocks(container.current, shown, {
      current,
      incoming,
      both: "both",
    });
    if (active !== undefined) shown.reached(active);
  });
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
    : excerpt.text.replace(
        /^(<{7}|>{7})(?=\s|$)[^\r\n]*/gm,
        (_line, marker: string) =>
          `${marker} ${marker.startsWith("<") ? current : incoming}`,
      );

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const chosen = (event: Event) => choose(event);
    element.addEventListener("focusin", chosen);
    element.addEventListener("pointerdown", chosen);
    return () => {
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
      overflow: "scroll",
      disableFileHeader: true,
      disableLineNumbers: true,
    } as const;
    const file = resolved
      ? new ResolvedFile(options, pool)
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
    if (active !== undefined && request >= 0 && firstLine > 0) mark();
  }, [active, request, firstLine]);

  return (
    <>
      <div className="flex min-h-7 items-center gap-2 border-border border-b bg-muted/40 px-3">
        <p className="flex-1 font-mono text-muted-foreground text-meta">
          Line {excerpt.line.toLocaleString()}
        </p>
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Edit from line ${excerpt.line.toLocaleString()}`}
          disabled={!editable}
          onClick={onEdit}
        >
          Edit
        </Button>
      </div>
      <div ref={container} />
    </>
  );
}

export function ExcerptEditor({
  draft,
  excerpt,
  disabled,
  onChange,
  onCancel,
  onSave,
}: {
  readonly draft: ConflictDraft;
  readonly excerpt: ConflictExcerpt | undefined;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
  readonly onCancel: () => void;
  readonly onSave: (edit: TextEdit | null) => void;
}) {
  const text = draft.text.replaceAll("\r\n", "\n");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  const unchanged = draft.text === draft.original;
  const save = () => {
    if (excerpt !== undefined && !disabled) onSave(handEdit(excerpt, text));
  };
  return (
    <>
      <div className="flex min-h-7 items-center gap-1 border-border border-b bg-muted/40 px-3">
        <p
          className="flex-1 font-mono text-muted-foreground text-meta"
          role={excerpt === undefined ? "alert" : undefined}
        >
          {excerpt === undefined
            ? "These lines changed. Copy your text, then cancel."
            : `Line ${excerpt.line.toLocaleString()}`}
        </p>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="xs"
          aria-keyshortcuts={shortcutAria("submit")}
          disabled={disabled || excerpt === undefined}
          onClick={save}
        >
          Save
          <ShortcutKeys name="submit" />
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
          else if (isShortcut("submit", event)) save();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
    </>
  );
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
    }
  }
  return found;
}

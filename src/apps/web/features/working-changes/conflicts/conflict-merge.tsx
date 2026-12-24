import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ConflictDocument,
  ConflictExcerpt,
  ConflictPath,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import {
  isShortcut,
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import {
  ExcerptBlocks,
  ExcerptEditor,
} from "#web/features/working-changes/conflicts/conflict-excerpt.tsx";
import { sideName } from "#web/features/working-changes/conflicts/conflict-versions.tsx";
import { useConflictBlocks } from "#web/features/working-changes/conflicts/use-conflict-blocks.ts";
import {
  editExcerpts,
  type TextEdit,
  useConflictEdits,
} from "#web/features/working-changes/conflicts/use-conflict-edits.ts";
import { useConflictActions } from "#web/features/working-changes/conflicts/use-conflicts.ts";
import type { MergeProgress } from "#web/features/working-changes/conflicts/use-merge-progress.ts";
import { WholeFileMenu } from "#web/features/working-changes/conflicts/whole-file-menu.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { focusWasLost } from "#web/lib/focus.ts";

const diffsStyle = {
  "--diffs-font-family": "var(--font-mono)",
  "--diffs-font-size": "var(--text-meta)",
  "--diffs-line-height": "20px",
} as CSSProperties;

export function ConflictMerge({
  conflicts,
  input,
  document,
  writable,
}: {
  readonly conflicts: Pick<
    WorkingChangesView["conflicts"],
    "progress" | "showNext" | "sides"
  >;
  readonly input: ConflictPath;
  readonly document: ConflictDocument;
  readonly writable: boolean;
}) {
  const revision = document.file.revision;
  const progress = conflicts.progress.of(input.path);
  const excerpts =
    (progress?.revision === revision ? progress.excerpts : undefined) ??
    document.excerpts;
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
  const rows = useVirtualizer({
    count: excerpts.length,
    getScrollElement: () => pane.current,
    getItemKey: excerptKey,
    estimateSize: (index) => excerptHeight(excerpts[index]),
    overscan: 2,
  });
  const blocks = useConflictBlocks(excerpts, pane, rows);
  const draft = conflicts.progress.draft(input.path);
  const editing =
    draft === undefined
      ? undefined
      : nearestExcerpt(excerpts, draft.original, draft.line);
  const locked = !writable || actions.busy || edits.running;
  const disabled = locked || draft !== undefined;
  const undoable = stepsAt(progress, revision);
  const undo = async () => {
    const previous = undoable.at(-1);
    if (previous === undefined || disabled) return;
    const restored = await edits.apply(revision, previous);
    if (restored)
      conflicts.progress.record(
        input.path,
        restored,
        editExcerpts(excerpts, previous),
        () => undoable.slice(0, -1),
      );
  };
  const change = async (from: string, { edit, undo }: TextEdit) => {
    if (!writable || actions.busy) return false;
    actions.cancel();
    const { scrollTop = 0, clientHeight = 0 } = pane.current ?? {};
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
      (past) => [...stepsAt(past, from), undo],
    );
    blocks.resolved();
    return true;
  };
  const closeEditor = () => conflicts.progress.setDraft(input.path, undefined);
  const save = async (edited: TextEdit | null) => {
    if (edited === null || (await change(revision, edited))) closeEditor();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target instanceof HTMLTextAreaElement) return;
    const key = keyAction(event);
    if (key === null) return;
    event.preventDefault();
    if (key === "undo") void undo();
    else blocks.move(key, true);
  };
  useEffect(() => {
    const inMenu = window.document.activeElement?.closest('[role="menu"]');
    if (!inMenu && focusWasLost()) root.current?.focus({ preventScroll: true });
  });
  return (
    <section
      ref={root}
      tabIndex={-1}
      className="flex h-full min-h-0 min-w-0 flex-col bg-background outline-none"
      aria-label="Conflict"
      onKeyDown={onKeyDown}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-border border-b p-2">
        <span className="px-1 text-meta whitespace-nowrap text-muted-foreground">
          {document.file.openRegions}/{total} open
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Previous conflict"
          aria-keyshortcuts={shortcutAria("previous")}
          disabled={blocks.count === 0}
          onClick={() => blocks.move(-1)}
        >
          <IconArrowUp aria-hidden="true" className="size-3.5" />
        </Button>
        {blocks.active === undefined ? null : (
          <span
            aria-atomic="true"
            aria-live="polite"
            className="text-meta whitespace-nowrap tabular-nums"
          >
            <span className="sr-only">Conflict </span>
            {blocks.active.position + 1} of {blocks.count}
            <span className="sr-only">
              {`, line ${blocks.active.line.toLocaleString()}`}
            </span>
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Next conflict"
          aria-keyshortcuts={shortcutAria("next")}
          disabled={blocks.count === 0}
          onClick={() => blocks.move(1)}
        >
          <IconArrowDown aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="xs"
          aria-keyshortcuts={shortcutAria("undo")}
          disabled={disabled || undoable.length === 0}
          onClick={() => void undo()}
        >
          Undo
          <ShortcutKeys name="undo" />
        </Button>
        <span className="flex-1" />
        <WholeFileMenu
          key={revision}
          file={document.file}
          sides={conflicts.sides}
          disabled={disabled}
          onChoose={(choice) => actions.choose(input.path, choice)}
        />
        {actions.confirming === input.path ? (
          <Confirmation
            title="Conflict markers remain"
            action="Mark resolved anyway"
            busy={actions.busy}
            disabled={disabled}
            onCancel={actions.cancel}
            onConfirm={() => void actions.resolve(input.path, true)}
            className="flex-nowrap"
          />
        ) : (
          <Button
            size="xs"
            disabled={disabled}
            onClick={() => void actions.resolve(input.path, false)}
          >
            Mark resolved
          </Button>
        )}
      </div>
      <section
        ref={pane}
        aria-label="Working file"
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
                    current={sideName(conflicts.sides, "current")}
                    incoming={sideName(conflicts.sides, "incoming")}
                    blocks={blocks.within(item.index)}
                    editable={!disabled}
                    onEdit={() =>
                      conflicts.progress.setDraft(input.path, {
                        original: excerpt.text,
                        line: excerpt.line,
                        text: excerpt.text,
                      })
                    }
                    onResolve={(edit) => void change(revision, edit)}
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

function stepsAt(progress: MergeProgress | undefined, revision: string) {
  return progress?.revision === revision ? progress.steps : [];
}

function nearestExcerpt(
  excerpts: readonly ConflictExcerpt[],
  text: string,
  line: number,
) {
  return excerpts
    .flatMap((excerpt, index) =>
      excerpt.text === text
        ? [{ index, distance: Math.abs(excerpt.line - line) }]
        : [],
    )
    .sort((left, right) => left.distance - right.distance)[0]?.index;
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
  return 28 + 20 * (excerpt?.text.split("\n").length ?? 10);
}

function keyAction(event: KeyboardEvent<HTMLElement>) {
  if (isShortcut("previous", event)) return -1;
  if (isShortcut("next", event)) return 1;
  if (isShortcut("undo", event)) return "undo";
  return null;
}

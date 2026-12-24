import {
  type MergeConflictRegion,
  type MergeConflictResolution,
  File as ResolvedFile,
  UnresolvedFile,
} from "@pierre/diffs";
import { useWorkerPool } from "@pierre/diffs/react";
import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useEffectEvent,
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
  diffSurfaceCSS,
  diffThemes,
} from "#web/features/file-diff/diff-content.tsx";
import { useTheme } from "#web/features/theme/theme.ts";
import {
  resolutionEdit,
  useConflictEdits,
} from "#web/features/working-changes/conflicts/use-conflict-edits.ts";
import {
  type ConflictEdit,
  type MergeProgress,
  useConflictActions,
} from "#web/features/working-changes/conflicts/use-conflicts.ts";
import { WholeFileMenu } from "#web/features/working-changes/conflicts/whole-file-menu.tsx";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { focusWasLost } from "#web/lib/focus.ts";

const diffsStyle = {
  "--diffs-font-family": "var(--font-mono)",
  "--diffs-font-size": "var(--text-meta)",
  "--diffs-line-height": "20px",
} as CSSProperties;

const blockLead = 48;

export function ConflictMerge({
  conflicts,
  input,
  document,
  writable,
}: {
  readonly conflicts: Pick<
    WorkingChangesView["conflicts"],
    "progress" | "showNext"
  >;
  readonly input: ConflictPath;
  readonly document: ConflictDocument;
  readonly writable: boolean;
}) {
  const revision = document.file.revision;
  const progress = conflicts.progress.of(input.path);
  const [failures, setFailures] = useState(0);
  const edits = useConflictEdits(input);
  const actions = useConflictActions(input, {
    revision: () => revision,
    onResolved: conflicts.showNext,
  });
  const total = Math.max(progress?.total ?? 0, document.file.openRegions);
  const root = useRef<HTMLElement>(null);
  const pane = useRef<HTMLElement>(null);
  const keys = useMemo(
    () => excerptKeys(document.excerpts),
    [document.excerpts],
  );
  const excerptKey = useCallback(
    (index: number) => keys[index] ?? String(index),
    [keys],
  );
  const rows = useVirtualizer({
    count: document.excerpts.length,
    getScrollElement: () => pane.current,
    getItemKey: excerptKey,
    estimateSize: (index) => excerptHeight(document.excerpts[index]),
    overscan: 2,
  });
  const disabled = !writable || actions.busy || edits.running;
  const undoable = stepsAt(progress, revision);
  const undo = async () => {
    const previous = undoable.at(-1);
    if (previous === undefined || disabled) return;
    const restored = await edits.apply(revision, previous);
    if (restored)
      conflicts.progress.record(input.path, restored, () =>
        undoable.slice(0, -1),
      );
  };
  const resolveBlock = (
    from: string,
    edit: ConflictEdit,
    reverse: ConflictEdit,
  ) => {
    if (!writable || actions.busy) return null;
    actions.cancel();
    return edits.apply(from, edit)?.then((applied) => {
      if (applied === undefined) setFailures((count) => count + 1);
      else
        conflicts.progress.record(input.path, applied, (past) => [
          ...stepsAt(past, from),
          reverse,
        ]);
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const key = keyAction(event);
    if (key === null) return;
    event.preventDefault();
    if (key === "undo") void undo();
    else jumpToBlock(pane.current, key);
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
          aria-keyshortcuts="Alt+ArrowUp"
          onClick={() => jumpToBlock(pane.current, -1)}
        >
          <IconArrowUp aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Next conflict"
          aria-keyshortcuts="Alt+ArrowDown"
          onClick={() => jumpToBlock(pane.current, 1)}
        >
          <IconArrowDown aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="xs"
          aria-keyshortcuts="Control+Z Meta+Z"
          disabled={disabled || undoable.length === 0}
          onClick={() => void undo()}
        >
          Undo
        </Button>
        <span className="flex-1" />
        <WholeFileMenu
          key={revision}
          file={document.file}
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
        <div className="relative" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map((item) => {
            const excerpt = document.excerpts[item.index];
            if (excerpt === undefined) return null;
            return (
              <div
                key={`${failures}:${excerptKey(item.index)}`}
                data-index={item.index}
                ref={rows.measureElement}
                className="absolute inset-x-0 top-0"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <ExcerptBlocks
                  id={excerptKey(item.index)}
                  path={input.path}
                  revision={revision}
                  excerpt={excerpt}
                  resolved={document.file.openRegions === 0}
                  onResolve={resolveBlock}
                />
              </div>
            );
          })}
        </div>
      </section>
    </section>
  );
}

function ExcerptBlocks({
  id,
  path,
  revision,
  excerpt,
  resolved,
  onResolve,
}: {
  readonly id: string;
  readonly path: string;
  readonly revision: string;
  readonly excerpt: ConflictExcerpt;
  readonly resolved: boolean;
  readonly onResolve: (
    revision: string,
    edit: ConflictEdit,
    reverse: ConflictEdit,
  ) => Promise<void> | null | undefined;
}) {
  const pool = useWorkerPool();
  const theme = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const act = useEffectEvent(
    (conflict: MergeConflictRegion, resolution: MergeConflictResolution) => {
      const { edit, undo } = resolutionEdit(excerpt, conflict, resolution);
      void onResolve(revision, edit, undo);
    },
  );
  const { text } = excerpt;

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const options = {
      theme: diffThemes,
      themeType: theme,
      unsafeCSS: diffSurfaceCSS,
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
          },
          pool,
        );
    file.render({
      file: {
        name: path,
        contents: text,
        cacheKey: `${id}:${path}`,
      },
      containerWrapper: element,
    });
    return () => file.cleanUp();
  }, [id, text, path, resolved, pool, theme]);

  return (
    <>
      <p className="border-border border-b bg-muted/40 px-3 py-1 font-mono text-muted-foreground text-meta">
        Line {excerpt.line.toLocaleString()}
      </p>
      <div ref={container} />
    </>
  );
}

function stepsAt(progress: MergeProgress | undefined, revision: string) {
  return progress?.revision === revision ? progress.steps : [];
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

function jumpToBlock(pane: HTMLElement | null, direction: 1 | -1) {
  if (pane === null) return;
  const blocks = [...pane.querySelectorAll("diffs-container")].flatMap(
    (container) => [
      ...(container.shadowRoot?.querySelectorAll(
        '[data-merge-conflict="marker-start"]',
      ) ?? []),
    ],
  );
  const top = pane.getBoundingClientRect().top + blockLead;
  const offsets = blocks.map(
    (block) => block.getBoundingClientRect().top - top,
  );
  const offset =
    direction === 1
      ? offsets.find((candidate) => candidate > 1)
      : offsets.findLast((candidate) => candidate < -1);
  if (offset !== undefined) pane.scrollBy({ top: offset });
}

function keyAction(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey && event.key === "ArrowUp") return -1;
  if (event.altKey && event.key === "ArrowDown") return 1;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z")
    return "undo";
  return null;
}

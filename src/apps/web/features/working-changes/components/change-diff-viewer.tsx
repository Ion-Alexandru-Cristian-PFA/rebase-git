import type {
  AnnotationSide,
  DiffLineAnnotation,
  Hunk,
  SelectedLineRange,
} from "@pierre/diffs";
import { IconCheck, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { IgnoreRule } from "#contracts/repository-changes/repository-changes.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  DiffContent,
  type RevealRange,
} from "#web/features/file-diff/diff-content.tsx";
import { DiffDisplayControls } from "#web/features/file-diff/diff-display-controls.tsx";
import {
  contentUnchanged,
  createChangeDiffModel,
} from "#web/features/file-diff/diff-model.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import {
  changeSectionLabels,
  focusAfterFiles,
} from "#web/features/working-changes/components/change-file-section.tsx";
import { viewedChange } from "#web/features/working-changes/hooks/use-change-selection.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { IgnoreRuleLine } from "#web/features/working-changes/ignore-paths.tsx";

type DiffView = Pick<
  WorkingChangesView,
  | "changes"
  | "diff"
  | "selection"
  | "preferences"
  | "choosePreferences"
  | "busy"
  | "loading"
  | "ignore"
  | "discardBlocked"
>;

export interface HunkChoice {
  readonly revision: string;
  readonly index: number;
  readonly written?: boolean;
}

export default function ChangeDiffViewer({
  view,
  writable,
  act,
  hunk,
  onHunk,
  ignoreRule,
}: {
  readonly view: DiffView;
  readonly ignoreRule: IgnoreRule | null;
  readonly writable: boolean;
  readonly act: ChangeAction;
  readonly hunk: HunkChoice | null;
  readonly onHunk: (hunk: HunkChoice | null, instead?: HunkChoice) => void;
}) {
  const { changes, selection, loading } = view;
  const diff = view.diff.value ?? null;
  const section = selection?.section === "staged" ? "staged" : "unstaged";
  const files = changes?.[section] ?? [];
  const file = files.find(
    (entry) => entry.path === viewedChange(selection)?.path,
  );
  const previousPath = file?.previousPath ?? null;
  const { metadata, hasHiddenContext } = useMemo(
    () => createChangeDiffModel(diff, previousPath),
    [diff, previousPath],
  );
  const lineActions = diff?.kind === "text";
  const side: AnnotationSide =
    metadata?.type === "deleted" ? "deletions" : "additions";
  const hunks = useMemo(
    () =>
      (lineActions ? metadata?.hunks : undefined)?.flatMap((content) => {
        const range = hunkRange(content);
        return range
          ? [
              {
                range,
                lines: hunkLines(content),
                anchor: { side, lineNumber: hunkAnchorLine(content) },
              },
            ]
          : [];
      }) ?? [],
    [lineActions, metadata, side],
  );
  const newUi = useNewUi();
  const wholeFile = diff?.kind === "partial";
  const anchors = useMemo((): DiffLineAnnotation<number>[] => {
    if (!newUi) return [];
    if (wholeFile) return [{ side, lineNumber: 0, metadata: 0 }];
    return hunks.map(({ anchor }, metadata) => ({ ...anchor, metadata }));
  }, [hunks, newUi, side, wholeFile]);
  const revision = diff?.revision;
  const current =
    hunk !== null && hunk.revision === revision && hunks.length > 0
      ? Math.min(hunk.index, hunks.length - 1)
      : null;
  const [chosen, setChosen] = useState<{
    readonly revision: string | undefined;
    readonly range: SelectedLineRange | null;
  }>();
  const selected =
    current !== null
      ? (hunks[current]?.range ?? null)
      : chosen?.revision === revision
        ? (chosen?.range ?? null)
        : null;
  const revealRange = useRef<RevealRange>(undefined);
  const revealedRevision = useRef<string>(undefined);
  const region = useRef<HTMLElement>(null);
  const pendingReveal = useRef<SelectedLineRange | null>(null);
  const reveal = (range: SelectedLineRange) => {
    pendingReveal.current = revealRange.current?.(range) ? null : range;
  };
  const selectHunk = (index: number) => {
    const next = hunks[index];
    if (next === undefined || revision === undefined) return;
    setChosen(undefined);
    onHunk({ revision, index });
    reveal(next.range);
  };
  const revealNext = useEffectEvent(reveal);
  const next = hunk?.written ? selected : null;
  useEffect(() => {
    if (next !== null) revealNext(next);
  }, [next]);
  const selectLines = (range: SelectedLineRange | null) => {
    setChosen({ revision, range });
    onHunk(null);
  };
  const lines = useMemo(
    () =>
      current !== null
        ? (hunks[current]?.lines ?? [])
        : lineActions && metadata
          ? selectedDiffLines(metadata, selected)
          : [],
    [current, hunks, lineActions, metadata, selected],
  );
  const action = section === "unstaged" ? "stage" : "unstage";
  const label = section === "unstaged" ? "Stage" : "Unstage";
  const disabled = !writable || view.busy || loading;
  const discardDisabled = disabled || view.discardBlocked !== undefined;
  const scope = current === null ? "lines" : "hunk";
  const actionId = (name: string | number) =>
    `change-action-${section}-${encodeURIComponent(file?.path ?? "")}-${name}`;
  const rowsAfter = (path: string) =>
    focusAfterFiles(
      section,
      files.map((entry) => entry.path),
      [path],
      path,
    );
  const actOnLines = async (
    lineAction: "stage" | "unstage" | "discard",
    ids: readonly string[],
    focusNext: readonly string[],
  ) => {
    if (diff === null) return;
    const written = await act(
      lineAction,
      section,
      {
        _tag: "Lines",
        path: diff.path,
        revision: diff.revision,
        lines: ids,
      },
      [...focusNext, ...rowsAfter(diff.path)],
    );
    if (hunk !== null && current !== null && written?.diff)
      onHunk(
        { revision: written.diff.revision, index: current, written: true },
        hunk,
      );
  };
  const empty = changes !== undefined && file === undefined;
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col bg-background"
      aria-label="File diff"
      ref={region}
    >
      <DiffDisplayControls
        expanded={view.diff.expanded}
        onExpand={!empty && hasHiddenContext ? view.diff.expand : undefined}
        preferences={view.preferences}
        onPreferences={view.choosePreferences}
        region={region}
      >
        {hunks.length > 0 && !empty ? (
          <fieldset aria-label="Hunks" className="flex items-center">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Previous hunk"
              disabled={current === 0}
              onClick={() =>
                selectHunk(current === null ? hunks.length - 1 : current - 1)
              }
            >
              <IconChevronUp />
            </Button>
            <span className="min-w-[4ch] px-0.5 text-center text-meta tabular-nums whitespace-nowrap text-muted-foreground">
              <span aria-hidden="true">
                {`${current === null ? "–" : current + 1}/${hunks.length}`}
              </span>
              <span className="sr-only">
                {current === null
                  ? `${hunks.length} ${hunks.length === 1 ? "hunk" : "hunks"}`
                  : `Hunk ${current + 1} of ${hunks.length}`}
              </span>
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Next hunk"
              disabled={current === hunks.length - 1}
              onClick={() => selectHunk(current === null ? 0 : current + 1)}
            >
              <IconChevronDown />
            </Button>
          </fieldset>
        ) : null}
      </DiffDisplayControls>
      {lines.length > 0 ? (
        <div className="order-last flex shrink-0 flex-wrap items-center gap-2 border-border border-t bg-accent/40 px-3 py-1.5">
          <span className="mr-auto text-meta">
            {`${lines.length} ${lines.length === 1 ? "line" : "lines"} selected`}
          </span>
          <Button
            size="xs"
            variant="destructive"
            disabled={discardDisabled}
            onClick={() =>
              actOnLines("discard", lines, [actionId("selection")])
            }
          >
            Discard {scope}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            id={actionId("selection")}
            onClick={() => actOnLines(action, lines, [actionId("selection")])}
          >
            {label} {scope}
          </Button>
        </div>
      ) : null}
      {ignoreRule === null ||
      !ignoreRule.inWorktree ||
      empty ||
      file === undefined ? null : (
        <div className="shrink-0 border-border border-b px-3 py-1.5">
          <IgnoreRuleLine
            rule={ignoreRule}
            untrack={{
              run: () => view.ignore.untrack(file.path),
              enabled: !disabled,
            }}
          />
        </div>
      )}
      {empty ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
          <IconCheck className="size-8" />
          <span className="text-body">
            No {section} changes{selection ? " in this file" : ""}
          </span>
        </div>
      ) : diff === null ? (
        <div className="flex flex-1 items-center justify-center text-control text-muted-foreground">
          {loading || selection ? "Loading changes…" : "Select a file"}
        </div>
      ) : previousPath !== null && contentUnchanged(diff) ? (
        <>
          <div className="shrink-0 break-all border-border border-b px-3 py-2 font-mono text-meta">
            {previousPath} → {diff.path}{" "}
            <span className="font-sans text-muted-foreground">
              {changeSectionLabels[section]}
            </span>
          </div>
          <p className="p-4 text-body text-muted-foreground">
            Content unchanged.
          </p>
        </>
      ) : (
        <DiffContent
          diff={diff}
          metadata={metadata}
          pathNote={changeSectionLabels[section]}
          preferences={view.preferences}
          expandContext={view.diff.expanded}
          loadWhole={view.diff.loadWhole}
          hunkAnnotations={
            anchors.length === 0
              ? undefined
              : {
                  anchors,
                  render: (index) => {
                    const run = (chosen: typeof action | "discard") =>
                      wholeFile
                        ? act(
                            chosen,
                            section,
                            { _tag: "Files", paths: [diff.path] },
                            rowsAfter(diff.path),
                          )
                        : actOnLines(chosen, hunks[index]?.lines ?? [], [
                            actionId(index),
                            actionId(index - 1),
                          ]);
                    const outdated = wholeFile && view.diff.outdated;
                    return (
                      <HunkActions
                        id={actionId(index)}
                        hunk={wholeFile ? null : index + 1}
                        label={label}
                        disabled={disabled || outdated}
                        discardDisabled={discardDisabled || outdated}
                        onDiscard={() => run("discard")}
                        onAct={() => run(action)}
                      />
                    );
                  },
                }
          }
          {...(lineActions
            ? { selection: { range: selected, onChange: selectLines } }
            : {})}
          onRender={(revealIn) => {
            revealRange.current = revealIn;
            if (revealedRevision.current !== diff.revision) {
              revealedRevision.current = diff.revision;
              if (selected !== null) pendingReveal.current = selected;
            }
            if (pendingReveal.current) reveal(pendingReveal.current);
          }}
        />
      )}
    </section>
  );
}

function HunkActions({
  id,
  hunk,
  label,
  disabled,
  discardDisabled,
  onDiscard,
  onAct,
}: {
  readonly id: string;
  readonly hunk: number | null;
  readonly label: string;
  readonly disabled: boolean;
  readonly discardDisabled: boolean;
  readonly onDiscard: () => void;
  readonly onAct: () => void;
}) {
  const target = hunk === null ? "file" : `hunk ${hunk}`;
  const shown = hunk === null ? " file" : "";
  return (
    <div className="flex justify-end gap-1.5 bg-repository px-3 py-1 font-sans">
      <Button
        aria-label={`Discard ${target}`}
        size="xs"
        variant="outline"
        disabled={discardDisabled}
        onClick={onDiscard}
      >
        Discard{shown}
      </Button>
      <Button
        id={id}
        aria-label={`${label} ${target}`}
        size="xs"
        variant="outline"
        disabled={disabled}
        onClick={onAct}
      >
        {label}
        {shown}
      </Button>
    </div>
  );
}

function hunkAnchorLine({ hunkContent: [first] }: Pick<Hunk, "hunkContent">) {
  return first?.type === "context" ? first.additionLineIndex + first.lines : 0;
}

function hunkRows(hunk: Pick<Hunk, "hunkContent">) {
  return hunk.hunkContent.flatMap((content) =>
    content.type === "change"
      ? [
          ...Array.from({ length: content.deletions }, (_, i) => ({
            old: content.deletionLineIndex + i + 1,
            next: 0,
            id: `-${content.deletionLineIndex + i + 1}`,
          })),
          ...Array.from({ length: content.additions }, (_, i) => ({
            old: 0,
            next: content.additionLineIndex + i + 1,
            id: `+${content.additionLineIndex + i + 1}`,
          })),
        ]
      : Array.from({ length: content.lines }, (_, i) => ({
          old: content.deletionLineIndex + i + 1,
          next: content.additionLineIndex + i + 1,
          id: "",
        })),
  );
}

export function hunkLines(hunk: Pick<Hunk, "hunkContent">) {
  return hunkRows(hunk).flatMap((row) => (row.id ? [row.id] : []));
}

export function hunkRange(
  hunk: Pick<Hunk, "hunkContent">,
): SelectedLineRange | null {
  const changes = hunk.hunkContent.flatMap((content) =>
    content.type === "change" ? [content] : [],
  );
  const first = changes[0];
  const last = changes.at(-1);
  if (!first || !last) return null;
  return {
    ...(first.deletions > 0
      ? { start: first.deletionLineIndex + 1, side: "deletions" }
      : { start: first.additionLineIndex + 1, side: "additions" }),
    ...(last.additions > 0
      ? { end: last.additionLineIndex + last.additions, endSide: "additions" }
      : { end: last.deletionLineIndex + last.deletions, endSide: "deletions" }),
  };
}

export function selectedDiffLines(
  diff: { readonly hunks: readonly Pick<Hunk, "hunkContent">[] },
  range: SelectedLineRange | null,
) {
  if (range === null) return [];
  const side = range.side ?? "additions";
  const endSide = range.endSide ?? side;
  if (side === endSide) {
    const low = Math.min(range.start, range.end);
    const high = Math.max(range.start, range.end);
    const line = (row: ReturnType<typeof hunkRows>[number]) =>
      side === "deletions" ? row.old : row.next;
    return diff.hunks
      .filter((hunk) => overlaps(hunkSpan(hunk, side), low, high))
      .flatMap(hunkRows)
      .filter((row) => row.id && line(row) >= low && line(row) <= high)
      .map((row) => row.id);
  }
  const first = diff.hunks.findIndex((hunk) =>
    overlaps(hunkSpan(hunk, side), range.start, range.start),
  );
  const last = diff.hunks.findIndex((hunk) =>
    overlaps(hunkSpan(hunk, endSide), range.end, range.end),
  );
  if (first < 0 || last < 0) return [];
  const rows = diff.hunks
    .slice(Math.min(first, last), Math.max(first, last) + 1)
    .flatMap(hunkRows);
  const start = rows.findIndex(
    (row) => (side === "deletions" ? row.old : row.next) === range.start,
  );
  const end = rows.findIndex(
    (row) => (endSide === "deletions" ? row.old : row.next) === range.end,
  );
  return start < 0 || end < 0
    ? []
    : rows
        .slice(Math.min(start, end), Math.max(start, end) + 1)
        .flatMap((row) => (row.id ? [row.id] : []));
}

function hunkSpan(
  { hunkContent }: Pick<Hunk, "hunkContent">,
  side: "deletions" | "additions",
) {
  const first = hunkContent[0];
  const last = hunkContent.at(-1);
  if (first === undefined || last === undefined) return null;
  const index = (content: typeof first) =>
    side === "deletions"
      ? content.deletionLineIndex
      : content.additionLineIndex;
  const length =
    last.type === "context"
      ? last.lines
      : side === "deletions"
        ? last.deletions
        : last.additions;
  return { from: index(first) + 1, to: index(last) + length };
}

function overlaps(
  span: { readonly from: number; readonly to: number } | null,
  start: number,
  end: number,
) {
  return span !== null && span.from <= end && span.to >= start;
}

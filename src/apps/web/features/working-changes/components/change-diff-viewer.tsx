import type { FileDiffMetadata, Hunk, SelectedLineRange } from "@pierre/diffs";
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
>;

export interface HunkChoice {
  readonly revision: string;
  readonly index: number;
  readonly text?: string | null;
  readonly writing?: boolean;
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
  readonly onHunk: (hunk: HunkChoice | null, afterWrite?: boolean) => void;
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
  const hunks = useMemo(
    () =>
      (lineActions ? metadata : undefined)?.hunks.flatMap((content) => {
        const range = hunkRange(content);
        return range && metadata
          ? [
              {
                range,
                lines: hunkLines(content),
                text: hunkText(metadata, content),
              },
            ]
          : [];
      }) ?? [],
    [lineActions, metadata],
  );
  const revision = diff?.revision;
  const current =
    hunk === null || revision === undefined
      ? null
      : locateHunk(hunks, revision, hunk);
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
    onHunk(chooseHunk(hunks, revision, index));
    reveal(next.range);
  };
  const revealFollowed = useEffectEvent(reveal);
  useEffect(() => {
    if (
      hunk === null ||
      hunk.writing ||
      revision === undefined ||
      (hunk.revision === revision && hunk.text !== undefined)
    )
      return;
    onHunk(current === null ? null : chooseHunk(hunks, revision, current));
    if (selected !== null) revealFollowed(selected);
  }, [hunk, revision, current, hunks, selected, onHunk]);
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
  const scope = current === null ? "lines" : "hunk";
  const actOnLines = async (
    lineAction: "stage" | "unstage" | "discard",
    ids: readonly string[],
  ) => {
    if (diff === null) return;
    const acting = current === null ? null : hunk;
    if (acting !== null) onHunk({ ...acting, writing: true });
    const written = await act(lineAction, section, {
      _tag: "Lines",
      path: diff.path,
      revision: diff.revision,
      lines: ids,
    });
    if (acting === null) return;
    onHunk(
      written === undefined
        ? acting
        : written.diff && {
            revision: written.diff.revision,
            index: acting.index,
          },
      true,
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
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-border border-b bg-accent/40 px-3 py-1.5">
          <span className="mr-auto text-meta">
            {`${lines.length} ${lines.length === 1 ? "line" : "lines"} selected`}
          </span>
          <Button
            size="xs"
            variant="destructive"
            disabled={disabled}
            onClick={() => actOnLines("discard", lines)}
          >
            Discard {scope}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={() => actOnLines(action, lines)}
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
            {previousPath} → {diff.path}
          </div>
          <p className="p-4 text-body text-muted-foreground">
            Content unchanged.
          </p>
        </>
      ) : (
        <DiffContent
          diff={diff}
          metadata={metadata}
          preferences={view.preferences}
          expandContext={view.diff.expanded}
          loadWhole={view.diff.loadWhole}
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

function hunkText(
  metadata: Pick<FileDiffMetadata, "additionLines" | "deletionLines">,
  hunk: Pick<Hunk, "hunkContent">,
) {
  return hunkRows(hunk)
    .map(({ old, next, id }) =>
      next === 0
        ? `-${metadata.deletionLines[old - 1]}`
        : `${id === "" ? " " : "+"}${metadata.additionLines[next - 1]}`,
    )
    .join("");
}

type HunkTexts = readonly { readonly text: string }[];

function chooseHunk(
  hunks: HunkTexts,
  revision: string,
  index: number,
): HunkChoice {
  const text = hunks[index]?.text;
  return {
    revision,
    index,
    text: onlyHunk(hunks, text) === null ? null : (text ?? null),
  };
}

function locateHunk(
  hunks: HunkTexts,
  revision: string,
  { revision: chosenIn, index, text }: HunkChoice,
) {
  if (chosenIn !== revision) return onlyHunk(hunks, text);
  return hunks.length === 0 ? null : Math.min(index, hunks.length - 1);
}

function onlyHunk(hunks: HunkTexts, text: string | null | undefined) {
  const index = hunks.findIndex((hunk) => hunk.text === text);
  return index >= 0 &&
    hunks.findLastIndex((hunk) => hunk.text === text) === index
    ? index
    : null;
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

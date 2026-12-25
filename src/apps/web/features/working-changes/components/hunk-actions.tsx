import type {
  AnnotationSide,
  DiffLineAnnotation,
  FileDiffMetadata,
} from "@pierre/diffs";
import { type ComponentProps, useMemo, useState } from "react";
import type {
  ChangeSection,
  MutateChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import type { HunkAnnotations } from "#web/features/file-diff/diff-content.tsx";
import {
  fileHunks,
  hunkAnchorLine,
  hunkLines,
  hunkRange,
  lineAbove,
  lineText,
  oldThenNew,
} from "#web/features/file-diff/diff-lines.ts";
import { cn } from "#web/lib/utils.ts";

export type SectionAction = MutateChanges["action"];

export const sectionActions: Record<
  ChangeSection,
  { readonly action: SectionAction; readonly label: string }
> = {
  unstaged: { action: "stage", label: "Stage" },
  staged: { action: "unstage", label: "Unstage" },
};

export function useDiffHunks(
  diff: ChangeDiff | null,
  metadata: FileDiffMetadata | undefined,
  split = false,
) {
  const readable = diff?.kind === "text" || diff?.kind === "partial";
  return useMemo(() => {
    const content = readable && metadata ? fileHunks(metadata) : [];
    const side: AnnotationSide =
      metadata?.type === "deleted" ? "deletions" : "additions";
    const hunks = content.flatMap((hunk) => {
      const range = hunkRange(hunk, split);
      return range
        ? [
            {
              range,
              lines: hunkLines(hunk),
              start: hunkAnchorLine(hunk),
              changes: oldThenNew(hunk.hunkContent).filter(
                ({ type }) => type === "change",
              ).length,
            },
          ]
        : [];
    });
    return {
      content,
      split,
      hunks,
      side,
      width: (line: number, on: AnnotationSide) =>
        metadata === undefined
          ? 0
          : lineText(metadata, line, on).trimEnd().replaceAll("\t", "  ")
              .length,
      anchors: hunks.map(
        ({ start }, metadata): DiffLineAnnotation<number> => ({
          side,
          lineNumber: start,
          metadata,
        }),
      ),
    };
  }, [readable, metadata, split]);
}

export function changeActionId(
  section: ChangeSection,
  path: string,
  name: string | number,
) {
  return `change-action-${section}-${encodeURIComponent(path)}-${name}`;
}

export function usePointedHunk(
  { hunks }: ReturnType<typeof useDiffHunks>,
  revision: string | undefined,
) {
  const [pointed, onPoint] = useState<number | null>(null);
  const [shown, setShown] = useState(revision);
  if (shown !== revision) {
    setShown(revision);
    onPoint(null);
  }
  return {
    range: pointed === null ? undefined : hunks[pointed]?.range,
    onPoint,
  };
}

const selectedLines = -1;
export const actionsWithin = 60;
const onLine =
  "absolute right-0 bottom-0 z-1 flex h-full min-h-5 items-center justify-end pb-px bg-repository pr-2 pl-1 [&_button]:px-1.5 before:absolute before:inset-y-0 before:right-full before:w-6 before:bg-linear-to-r before:from-transparent before:to-repository [&_button]:relative [&_button]:h-[calc(50%+10px)] [&_button]:rounded-[4px] [&_button:last-child]:not-focus-visible:border-field-border [&_button:not(:last-child)]:not-focus-visible:not-hover:border-transparent [&_button]:shadow-none [&_button]:after:absolute [&_button]:after:inset-x-0 [&_button]:after:-top-2 [&_button]:after:bottom-0";

export interface LineActions {
  readonly lines: readonly string[];
  readonly run: (action: SectionAction) => void;
}

export function hunkAnnotations(
  {
    content,
    split,
    hunks,
    anchors,
    side,
    width,
  }: ReturnType<typeof useDiffHunks>,
  {
    section,
    path,
    marked,
    selected,
    onPoint,
    disabled,
    discardDisabled,
    discardHidden,
    run,
  }: {
    readonly section: ChangeSection;
    readonly path: string;
    readonly marked?: number | null;
    readonly selected?: LineActions | undefined;
    readonly onPoint: (hunk: number | null) => void;
    readonly disabled: boolean;
    readonly discardDisabled: boolean;
    readonly discardHidden: boolean;
    readonly run: (
      action: SectionAction,
      lines: readonly string[],
      focusNext: readonly string[],
    ) => void;
  },
): HunkAnnotations | undefined {
  if (anchors.length === 0) return undefined;
  const id = (index: number) => changeActionId(section, path, index);
  const [first] = selected?.lines ?? [];
  const above =
    first === undefined ? undefined : lineAbove(content, first, split);
  const chosen = new Set(selected?.lines);
  const { label } = sectionActions[section];
  const place = (start: number) =>
    start > 0 ? onLine : "flex justify-end bg-repository px-2 py-1";
  const near = (start: number, on: AnnotationSide, amount: string) =>
    start > 0 && width(start, on) * 0.46 + labels(amount) <= actionsWithin
      ? {
          right: `max(0px, 100% - ${actionsWithin}rem)`,
        }
      : undefined;
  const labels = (amount: string) =>
    actionsWidth(
      discardHidden
        ? [`${label}${amount}`]
        : [`Discard${amount}`, `${label}${amount}`],
    );
  const room = (start: number, on: AnnotationSide, amount: string) => ({
    paddingTop:
      start > 0
        ? `clamp(0px, (${width(start, on)}ch + ${labels(amount)}rem - 100%) * 999, 1.75rem)`
        : undefined,
  });
  return {
    anchors:
      above === undefined
        ? anchors
        : [
            ...anchors.filter(
              ({ metadata }) =>
                !hunks[metadata]?.lines.some((line) => chosen.has(line)),
            ),
            {
              side: above.side,
              lineNumber: above.line,
              metadata: selectedLines,
            },
          ],
    render: (index) =>
      index === selectedLines ? (
        selected === undefined ? null : (
          <div
            className="relative bg-repository"
            style={room(
              above?.line ?? 0,
              above?.side ?? side,
              ` ${lineCount(selected.lines.length)}`,
            )}
          >
            <div
              className={place(above?.line ?? 0)}
              style={near(
                above?.line ?? 0,
                above?.side ?? side,
                ` ${lineCount(selected.lines.length)}`,
              )}
            >
              <DiscardAndAct
                id={changeActionId(section, path, "selection")}
                section={section}
                target={lineCount(selected.lines.length)}
                named={lineCount(selected.lines.length)}
                disabled={disabled}
                discardDisabled={discardDisabled}
                discardHidden={discardHidden}
                onAct={selected.run}
              />
            </div>
          </div>
        )
      ) : (
        <div
          className="relative bg-repository"
          style={room(
            hunks[index]?.start ?? 0,
            side,
            changeAmount(hunks[index]?.changes),
          )}
        >
          <fieldset
            aria-label={`Hunk ${index + 1}`}
            onBlur={() => onPoint(null)}
            onFocus={() => onPoint(index)}
            onPointerEnter={() => onPoint(index)}
            onPointerLeave={() => onPoint(null)}
            className={cn("group/hunk", place(hunks[index]?.start ?? 0))}
            style={near(
              hunks[index]?.start ?? 0,
              side,
              changeAmount(hunks[index]?.changes),
            )}
          >
            <DiscardAndAct
              id={id(index)}
              section={section}
              target={`hunk ${index + 1}`}
              changes={hunks[index]?.changes}
              disabled={disabled}
              discardDisabled={discardDisabled}
              discardHidden={discardHidden}
              discardOnHover={index !== marked}
              onAct={(action) =>
                run(action, hunks[index]?.lines ?? [], [
                  id(index),
                  id(index - 1),
                ])
              }
            />
          </fieldset>
        </div>
      ),
  };
}

function changeAmount(changes = 1) {
  return changes > 1 ? ` ${changes} changes` : "";
}

function actionsWidth(labels: readonly string[]) {
  return labels.reduce(
    (width, label) => width + label.length * 0.42 + 1.25,
    0.75,
  );
}

export function DiscardAndAct({
  id,
  section,
  target,
  changes = 1,
  disabled,
  discardDisabled,
  discardHidden,
  discardOnHover = false,
  named,
  onAct,
}: {
  readonly id?: string;
  readonly section: ChangeSection;
  readonly target: string;
  readonly changes?: number | undefined;
  readonly disabled: boolean;
  readonly discardDisabled: boolean;
  readonly discardHidden: boolean;
  readonly discardOnHover?: boolean;
  readonly named?: string;
  readonly onAct: (action: SectionAction) => void;
}) {
  const { action, label } = sectionActions[section];
  const amount = changeAmount(changes);
  return (
    <div className="flex h-full items-center gap-1 font-sans">
      {discardHidden ? null : (
        <DiscardButton
          aria-label={`Discard${amount && `${amount} of`} ${target}`}
          className={
            discardOnHover
              ? "not-focus-visible:not-group-hover/hunk:[@media(hover:hover)]:pointer-events-none not-focus-visible:not-group-hover/hunk:[@media(hover:hover)]:absolute not-focus-visible:not-group-hover/hunk:[@media(hover:hover)]:opacity-0"
              : undefined
          }
          size="xs"
          disabled={discardDisabled}
          onDiscard={() => onAct("discard")}
        >
          {named ? `Discard ${named}` : `Discard${amount}`}
        </DiscardButton>
      )}
      <Button
        id={id}
        aria-label={`${label}${amount && `${amount} of`} ${target}`}
        size="xs"
        variant="outline"
        disabled={disabled}
        onClick={() => onAct(action)}
      >
        {named ? `${label} ${named}` : `${label}${amount}`}
      </Button>
    </div>
  );
}

export function DiscardButton({
  onDiscard,
  ...props
}: Omit<ComponentProps<typeof Button>, "variant" | "onClick"> & {
  readonly onDiscard: () => void;
}) {
  return (
    <Button
      {...props}
      variant="remove"
      onClick={(event) => {
        if (event.detail <= 1) onDiscard();
      }}
    />
  );
}

function lineCount(lines: number) {
  return lines === 1 ? "line" : `${lines} lines`;
}

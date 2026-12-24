import type {
  AnnotationSide,
  DiffLineAnnotation,
  FileDiffMetadata,
} from "@pierre/diffs";
import { type ComponentProps, useMemo } from "react";
import type {
  ChangeSection,
  MutateChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import type { HunkAnnotations } from "#web/features/file-diff/diff-content.tsx";
import { ShortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import {
  fileHunks,
  hunkAnchorLine,
  hunkLines,
  hunkRange,
} from "#web/features/working-changes/components/diff-lines.ts";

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
) {
  const readable = diff?.kind === "text" || diff?.kind === "partial";
  return useMemo(() => {
    const content = readable && metadata ? fileHunks(metadata) : [];
    const side: AnnotationSide =
      metadata?.type === "deleted" ? "deletions" : "additions";
    const hunks = content.flatMap((hunk) => {
      const range = hunkRange(hunk);
      return range
        ? [{ range, lines: hunkLines(hunk), start: hunkAnchorLine(hunk) }]
        : [];
    });
    return {
      content,
      hunks,
      anchors: hunks.map(
        ({ start }, metadata): DiffLineAnnotation<number> => ({
          side,
          lineNumber: start,
          metadata,
        }),
      ),
    };
  }, [readable, metadata]);
}

export function changeActionId(
  section: ChangeSection,
  path: string,
  name: string | number,
) {
  return `change-action-${section}-${encodeURIComponent(path)}-${name}`;
}

export function hunkAnnotations(
  { hunks, anchors }: ReturnType<typeof useDiffHunks>,
  {
    section,
    path,
    marked,
    disabled,
    discardDisabled,
    run,
  }: {
    readonly section: ChangeSection;
    readonly path: string;
    readonly marked?: number | null;
    readonly disabled: boolean;
    readonly discardDisabled: boolean;
    readonly run: (
      action: SectionAction,
      lines: readonly string[],
      focusNext: readonly string[],
    ) => void;
  },
): HunkAnnotations | undefined {
  if (anchors.length === 0) return undefined;
  const id = (index: number) => changeActionId(section, path, index);
  return {
    anchors,
    render: (index) => (
      <div className="flex justify-end bg-repository px-3 py-1">
        <DiscardAndAct
          id={id(index)}
          section={section}
          target={`hunk ${index + 1}`}
          keys={index === marked}
          disabled={disabled}
          discardDisabled={discardDisabled}
          onAct={(action) =>
            run(action, hunks[index]?.lines ?? [], [id(index), id(index - 1)])
          }
        />
      </div>
    ),
  };
}

export function DiscardAndAct({
  id,
  section,
  target,
  keys = false,
  disabled,
  discardDisabled,
  onAct,
}: {
  readonly id?: string;
  readonly section: ChangeSection;
  readonly target: string;
  readonly keys?: boolean;
  readonly disabled: boolean;
  readonly discardDisabled: boolean;
  readonly onAct: (action: SectionAction) => void;
}) {
  const { action, label } = sectionActions[section];
  return (
    <div className="flex gap-1.5 font-sans">
      <DiscardButton
        aria-label={`Discard ${target}`}
        size="xs"
        disabled={discardDisabled}
        onDiscard={() => onAct("discard")}
      >
        Discard
        {keys ? <ShortcutKeys name="discard" /> : null}
      </DiscardButton>
      <Button
        id={id}
        aria-label={`${label} ${target}`}
        size="xs"
        variant="outline"
        disabled={disabled}
        onClick={() => onAct(action)}
      >
        {label}
        {keys ? <ShortcutKeys name="stage" /> : null}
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
      variant="ghost"
      onKeyDown={(event) => {
        if (event.repeat && event.key === "Enter") event.preventDefault();
      }}
      onClick={(event) => {
        if (event.detail <= 1) onDiscard();
      }}
    />
  );
}

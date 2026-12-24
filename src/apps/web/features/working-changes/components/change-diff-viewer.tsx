import type { SelectedLineRange } from "@pierre/diffs";
import { IconCheck, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import type { IgnoreRule } from "#contracts/repository-changes/repository-changes.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  DiffContent,
  type RevealRange,
} from "#web/features/file-diff/diff-content.tsx";
import { DiffDisplayControls } from "#web/features/file-diff/diff-display-controls.tsx";
import { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import {
  isShortcut,
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { changeSectionLabels } from "#web/features/working-changes/components/change-file-row.tsx";
import {
  selectedDiffLines,
  stepLineSelection,
} from "#web/features/working-changes/components/diff-lines.ts";
import {
  changeActionId,
  DiscardButton,
  hunkAnnotations,
  type SectionAction,
  sectionActions,
  useDiffHunks,
} from "#web/features/working-changes/components/hunk-actions.tsx";
import { viewedChange } from "#web/features/working-changes/hooks/use-change-selection.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { IgnoreRuleLine } from "#web/features/working-changes/ignore-paths.tsx";

type DiffView = Pick<
  WorkingChangesView,
  | "rootId"
  | "active"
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

const regionId = "change-file-diff";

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
  filtered,
}: {
  readonly view: DiffView;
  readonly ignoreRule: IgnoreRule | null;
  readonly filtered: boolean;
  readonly writable: boolean;
  readonly act: ChangeAction;
  readonly hunk: HunkChoice | null;
  readonly onHunk: (hunk: HunkChoice | null, instead?: HunkChoice) => void;
}) {
  const { changes, selection, loading, preferences } = view;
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
  const diffHunks = useDiffHunks(diff, metadata);
  const { content, hunks } = diffHunks;
  const newUi = useNewUi();
  const revision = diff?.revision;
  const current =
    hunk !== null && hunk.revision === revision && hunks.length > 0
      ? Math.min(hunk.index, hunks.length - 1)
      : null;
  const [chosen, setChosen] = useState<{
    readonly revision: string | undefined;
    readonly range: SelectedLineRange | null;
    readonly lines?: readonly string[];
  }>();
  const picked = chosen?.revision === revision ? chosen : undefined;
  const selected =
    current !== null
      ? (hunks[current]?.range ?? null)
      : (picked?.range ?? null);
  const revealRange = useRef<RevealRange>(undefined);
  const revealedRevision = useRef<string>(undefined);
  const region = useRef<HTMLElement>(null);
  const changedLines = useRef<HTMLDivElement>(null);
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
  const stepHunk = (step: 1 | -1) =>
    selectHunk(
      current === null ? (step === 1 ? 0 : hunks.length - 1) : current + step,
    );
  const revealNext = useEffectEvent(reveal);
  const next = hunk?.written ? selected : null;
  useEffect(() => {
    if (next !== null) revealNext(next);
  }, [next]);
  const selectLines = (
    range: SelectedLineRange | null,
    lines?: readonly string[],
  ) => {
    setChosen({ revision, range, ...(lines === undefined ? {} : { lines }) });
    onHunk(null);
  };
  const lines = useMemo(
    () =>
      current !== null
        ? (hunks[current]?.lines ?? [])
        : (picked?.lines ?? selectedDiffLines({ hunks: content }, selected)),
    [current, hunks, content, picked, selected],
  );
  const { action, label } = sectionActions[section];
  const partial = !preferences.hideWhitespace;
  const disabled = !writable || view.busy || loading;
  const discardDisabled = disabled || view.discardBlocked !== undefined;
  const scope = current === null ? "lines" : "hunk";
  const selectionId = changeActionId(section, file?.path ?? "", "selection");
  const actOnLines = async (
    lineAction: SectionAction,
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
      [...focusNext, regionId],
    );
    if (hunk !== null && current !== null && written?.diff)
      onHunk(
        { revision: written.diff.revision, index: current, written: true },
        hunk,
      );
  };
  const handleLineKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (
      event.target !== event.currentTarget ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const { key } = event;
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      const whole = event.shiftKey || current === null;
      const stepped = stepLineSelection(
        whole ? content : content.slice(current, current + 1),
        whole ? selected : null,
        key === "ArrowDown" ? 1 : -1,
        event.shiftKey,
      );
      if (stepped === null) return;
      selectLines(stepped.range, stepped.lines);
      reveal(stepped.cursor);
      return;
    }
    const discards = isShortcut("discard", event);
    if ((!isShortcut("stage", event) && !discards) || lines.length === 0)
      return;
    event.preventDefault();
    if (event.repeat || (discards ? discardDisabled : disabled)) return;
    void actOnLines(discards ? "discard" : action, lines, []);
  };
  const handleHunkKey = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    if (
      event.defaultPrevented ||
      (!isShortcut("previous", event) && !isShortcut("next", event)) ||
      hunks.length === 0 ||
      !(target instanceof HTMLElement) ||
      target.closest("input, textarea") !== null ||
      (target !== document.body &&
        !document.getElementById(view.rootId)?.contains(target))
    )
      return;
    event.preventDefault();
    stepHunk(event.key === "ArrowDown" ? 1 : -1);
    (changedLines.current ?? region.current)?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!view.active) return;
    const onKeyDown = (event: KeyboardEvent) => handleHunkKey(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view.active]);
  const empty = changes !== undefined && file === undefined;
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col bg-background outline-none"
      id={regionId}
      aria-label="File diff"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || selected === null) return;
        event.preventDefault();
        event.stopPropagation();
        selectLines(null);
      }}
      ref={region}
    >
      {empty ? null : (
        <DiffDisplayControls
          expanded={view.diff.expanded}
          onExpand={hasHiddenContext ? view.diff.expand : undefined}
          preferences={preferences}
          onPreferences={view.choosePreferences}
          region={region}
        >
          {hunks.length > 0 ? (
            <fieldset aria-label="Hunks" className="flex items-center">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-keyshortcuts={shortcutAria("previous")}
                aria-label="Previous hunk"
                disabled={current === 0}
                onClick={() => stepHunk(-1)}
              >
                <IconChevronUp />
              </Button>
              <span className="min-w-[4ch] px-0.5 text-center text-meta tabular-nums whitespace-nowrap text-muted-foreground">
                {current === null ? (
                  `${hunks.length} ${hunks.length === 1 ? "hunk" : "hunks"}`
                ) : (
                  <>
                    <span aria-hidden="true">
                      {`${current + 1}/${hunks.length}`}
                    </span>
                    <span className="sr-only">
                      {`Hunk ${current + 1} of ${hunks.length}`}
                    </span>
                  </>
                )}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-keyshortcuts={shortcutAria("next")}
                aria-label="Next hunk"
                disabled={current === hunks.length - 1}
                onClick={() => stepHunk(1)}
              >
                <IconChevronDown />
              </Button>
            </fieldset>
          ) : null}
        </DiffDisplayControls>
      )}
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
          {filtered ? null : <IconCheck className="size-8" />}
          <span className="text-body">
            {filtered ? "No matching files" : "No changes"}
          </span>
        </div>
      ) : diff === null ? (
        <div className="flex flex-1 items-center justify-center text-control text-muted-foreground">
          {loading || selection ? "Loading changes…" : "Select a file"}
        </div>
      ) : (
        <DiffContent
          diff={diff}
          read={view.diff}
          metadata={metadata}
          previousPath={previousPath}
          pathNote={changeSectionLabels[section]}
          preferences={preferences}
          hunkAnnotations={
            newUi && partial
              ? hunkAnnotations(diffHunks, {
                  section,
                  path: diff.path,
                  marked: current,
                  disabled,
                  discardDisabled,
                  run: (chosen, ids, focusNext) =>
                    void actOnLines(chosen, ids, focusNext),
                })
              : undefined
          }
          selection={{
            range: selected,
            ...(partial
              ? {
                  edit: {
                    onChange: selectLines,
                    onKeyDown: handleLineKey,
                    ref: changedLines,
                  },
                }
              : {}),
          }}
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
      {empty || hunks.length === 0 ? null : !partial ? (
        <DiffBar text={`Show whitespace to ${label.toLowerCase()} hunks`}>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              view.choosePreferences({ ...preferences, hideWhitespace: false })
            }
          >
            Show whitespace
          </Button>
        </DiffBar>
      ) : lines.length > 0 && !(newUi && current !== null) ? (
        <DiffBar
          text={`${lines.length} ${lines.length === 1 ? "line" : "lines"} selected`}
        >
          <DiscardButton
            size="xs"
            disabled={discardDisabled}
            onDiscard={() => actOnLines("discard", lines, [selectionId])}
          >
            Discard {scope}
            <ShortcutKeys name="discard" />
          </DiscardButton>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            id={selectionId}
            onClick={() => actOnLines(action, lines, [selectionId])}
          >
            {label} {scope}
            <ShortcutKeys name="stage" />
          </Button>
        </DiffBar>
      ) : null}
    </section>
  );
}

function DiffBar({
  text,
  children,
}: {
  readonly text: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-border border-t bg-accent/40 px-3 py-1.5">
      <span role="status" className="mr-auto text-meta">
        {text}
      </span>
      {children}
    </div>
  );
}

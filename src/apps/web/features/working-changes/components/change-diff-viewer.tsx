import type { SelectedLineRange } from "@pierre/diffs";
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
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import {
  DiffContent,
  showsRange,
} from "#web/features/file-diff/diff-content.tsx";
import { DiffDisplayControls } from "#web/features/file-diff/diff-display-controls.tsx";
import { useDiffFind } from "#web/features/file-diff/diff-find.tsx";
import {
  besideLine,
  linesRange,
  selectedDiffLines,
  stepLineSelection,
} from "#web/features/file-diff/diff-lines.ts";
import { DiffLoading } from "#web/features/file-diff/diff-loading.tsx";
import { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";
import {
  type FilePlace,
  UnreadDiff,
} from "#web/features/file-diff/diff-stack.tsx";
import {
  type FileBeside,
  HunkStepper,
  useRangeReveal,
} from "#web/features/file-diff/hunk-stepper.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { isInPopup, isShortcut } from "#web/features/shortcuts/shortcuts.tsx";
import {
  changeActionId,
  DiscardButton,
  hunkAnnotations,
  type SectionAction,
  sectionActions,
  useDiffHunks,
  usePointedHunk,
} from "#web/features/working-changes/components/hunk-actions.tsx";
import { viewedChange } from "#web/features/working-changes/hooks/use-change-selection.ts";
import type {
  ChangeAction,
  WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { IgnoreRuleLine } from "#web/features/working-changes/ignore-paths.tsx";
import { focusWasLost } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";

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
  readonly revision: string | undefined;
  readonly index: number;
  readonly written?: boolean;
}

export default function ChangeDiffViewer({
  view,
  writable,
  act,
  hunk,
  onHunk,
  fileBeside,
  fileMenu,
  onShow,
  ignoreRule,
  filtered,
  stacked,
}: {
  readonly view: DiffView;
  readonly ignoreRule: IgnoreRule | null;
  readonly filtered: boolean;
  readonly writable: boolean;
  readonly act: ChangeAction;
  readonly fileBeside: FileBeside;
  readonly fileMenu: () => readonly Action[];
  readonly onShow: () => void;
  readonly hunk: HunkChoice | null;
  readonly onHunk: (hunk: HunkChoice | null, instead?: HunkChoice) => void;
  readonly stacked?: (FilePlace & { readonly action: ReactNode }) | undefined;
}) {
  const focal = stacked?.active !== false;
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
  const [split, setSplit] = useState(preferences.split);
  const diffHunks = useDiffHunks(diff, metadata, split);
  const { content, hunks } = diffHunks;
  const newUi = useNewUi();
  const revision = diff?.revision;
  const loaded =
    diff !== null && diff.path === file?.path && !view.diff.outdated;
  const arriving = hunk !== null && hunk.revision === undefined;
  const current =
    hunk !== null &&
    (arriving ? loaded : hunk.revision === revision) &&
    hunks.length > 0
      ? Math.min(hunk.index, hunks.length - 1)
      : null;
  const [chosen, setChosen] = useState<{
    readonly revision: string | undefined;
    readonly range: SelectedLineRange | null;
  }>();
  const picked = chosen?.revision === revision ? chosen : undefined;
  const selected =
    current !== null
      ? (hunks[current]?.range ?? null)
      : (picked?.range ?? null);
  const pointed = usePointedHunk(diffHunks, revision);
  const revealedRevision = useRef<string>(undefined);
  const region = useRef<HTMLElement>(null);
  const changedLines = useRef<HTMLDivElement>(null);
  const { reveal, onRender } = useRangeReveal();
  const { find, bar, show } = useDiffFind(metadata, view.diff, region, reveal);
  const chosenLines = useMemo(
    () =>
      current === null
        ? selectedDiffLines({ hunks: content }, selected, split)
        : [],
    [current, content, selected, split],
  );
  const [firstChosen] = chosenLines;
  const chosenIn = hunks.findIndex(
    (hunk) => firstChosen !== undefined && hunk.lines.includes(firstChosen),
  );
  const place = current ?? (chosenIn < 0 ? null : chosenIn);
  const stepHunk = (step: 1 | -1) => {
    if (view.diff.loading) return;
    const index =
      place === null ? (step === 1 ? 0 : hunks.length - 1) : place + step;
    const next = hunks[index];
    if (next === undefined) return fileBeside(step)?.open();
    setChosen(undefined);
    onHunk({ revision, index });
    reveal(next.range);
  };
  const settle = useEffectEvent((loaded: boolean) => {
    if (
      focusWasLost() ||
      isInAnotherFile(document.activeElement, region.current)
    )
      region.current?.focus({ preventScroll: true });
    if (!loaded || current === null) return;
    onHunk({ revision, index: current, written: true }, hunk ?? undefined);
    if (document.activeElement === region.current)
      changedLines.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (arriving) settle(loaded);
  }, [arriving, loaded]);
  const revealNext = useEffectEvent(reveal);
  const next = hunk?.written ? selected : null;
  useEffect(() => {
    if (next !== null) revealNext(next);
  }, [next]);
  const selectLines = (range: SelectedLineRange | null) => {
    setChosen({ revision, range });
    onHunk(null);
  };
  const lines = current === null ? chosenLines : (hunks[current]?.lines ?? []);
  const choosing = current === null && lines.length > 0;
  const showSplit = (next: boolean) => {
    const kept = selectedDiffLines({ hunks: content }, selected, next);
    if (current === null && kept.join() !== lines.join()) selectLines(null);
    setSplit(next);
  };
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
    const side = { ArrowLeft: "deletions", ArrowRight: "additions" } as const;
    if (
      split &&
      selected !== null &&
      (key === "ArrowLeft" || key === "ArrowRight")
    ) {
      event.preventDefault();
      const beside = besideLine(content, selected, side[key]);
      if (beside === null) return;
      selectLines(beside);
      reveal(beside);
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      const whole = event.shiftKey || current === null;
      const stepped = stepLineSelection(
        whole ? content : content.slice(current, current + 1),
        whole ? selected : null,
        key === "ArrowDown" ? 1 : -1,
        event.shiftKey,
        split,
      );
      if (stepped === null) return;
      selectLines(stepped.range);
      reveal(stepped.cursor);
      return;
    }
    const discards = isShortcut("discard", event);
    if ((!isShortcut("stage", event) && !discards) || lines.length === 0)
      return;
    event.preventDefault();
    if (event.repeat || (discards ? discardDisabled : disabled)) return;
    const acted = linesRange(lines);
    if (
      acted !== null &&
      region.current !== null &&
      !showsRange(region.current, acted)
    ) {
      reveal(acted);
      return;
    }
    void actOnLines(discards ? "discard" : action, lines, []);
  };
  const handleHunkKey = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    if (
      event.defaultPrevented ||
      (!isShortcut("previous", event) && !isShortcut("next", event)) ||
      !(target instanceof HTMLElement) ||
      target.closest("input, textarea") !== null ||
      isInPopup(target) ||
      (target !== document.body &&
        !document.getElementById(view.rootId)?.contains(target))
    )
      return;
    const step = isShortcut("next", event) ? 1 : -1;
    if (hunks.length === 0 && fileBeside(step) === undefined) return;
    event.preventDefault();
    onShow();
    stepHunk(step);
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
      className={cn(
        "flex min-w-0 flex-col bg-repository outline-none",
        stacked === undefined && "h-full min-h-0",
      )}
      id={focal ? regionId : undefined}
      aria-label={stacked ? `Diff of ${file?.path}` : "File diff"}
      data-findable={
        (focal && (hunks.length > 0 || view.diff.loading)) || undefined
      }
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
          file={file}
          fileMenu={fileMenu}
          diff={diff}
          expanded={view.diff.expanded}
          onExpand={hasHiddenContext ? view.diff.expand : undefined}
          preferences={preferences}
          onPreferences={view.choosePreferences}
          find={bar}
          onFind={hunks.length > 0 ? show : undefined}
          region={region}
          stacked={stacked}
          actions={stacked?.action}
        >
          {current !== null ||
          hunks.length > (newUi && !view.diff.expanded ? 1 : 0) ? (
            <HunkStepper
              count={hunks.length}
              current={place}
              fileBeside={fileBeside}
              onStep={stepHunk}
            />
          ) : null}
        </DiffDisplayControls>
      )}
      <span aria-live="polite" className="sr-only">
        {choosing && selected !== null
          ? `Line ${selected.end} ${(selected.endSide ?? selected.side) === "deletions" ? "removed" : "added"}, ${lines.length} selected`
          : ""}
      </span>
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
        <div className="flex flex-1 items-center justify-center">
          <span className="text-body text-muted-foreground">
            {filtered ? "No matching files" : "No changes"}
          </span>
        </div>
      ) : newUi && view.diff.error ? (
        <div role="alert" className="p-3 text-body">
          {view.diff.error}{" "}
          <Button size="xs" variant="ghost" onClick={view.diff.retry}>
            Retry
          </Button>
        </div>
      ) : diff === null && stacked !== undefined ? (
        <UnreadDiff lines={file?.lines ?? null} />
      ) : diff === null && (loading || selection) ? (
        <DiffLoading />
      ) : diff === null ? (
        <div className="flex flex-1 items-center justify-center text-body text-muted-foreground">
          Select a file
        </div>
      ) : (
        <DiffContent
          diff={diff}
          read={view.diff}
          metadata={metadata}
          previousPath={previousPath}
          preferences={preferences}
          hunkAnnotations={
            newUi &&
            partial &&
            !(stacked && hunks.length === 1 && current === null && !choosing)
              ? hunkAnnotations(diffHunks, {
                  section,
                  path: diff.path,
                  marked: current,
                  selected: choosing
                    ? {
                        lines,
                        run: (chosen) =>
                          void actOnLines(chosen, lines, [selectionId]),
                      }
                    : undefined,
                  onPoint: pointed.onPoint,
                  disabled,
                  discardDisabled,
                  discardHidden: view.discardBlocked !== undefined,
                  run: (chosen, ids, focusNext) =>
                    void actOnLines(chosen, ids, focusNext),
                })
              : undefined
          }
          selection={{
            range:
              selected ?? (find === undefined ? (pointed.range ?? null) : null),
            hunk: selected === null || current !== null,
            ...(partial
              ? {
                  edit: {
                    onSplit: showSplit,
                    onChange: selectLines,
                    onKeyDown: handleLineKey,
                    ref: changedLines,
                  },
                }
              : {}),
          }}
          find={find}
          onRender={(revealIn) => {
            const fresh = revealedRevision.current !== diff.revision;
            revealedRevision.current = diff.revision;
            onRender(revealIn, fresh ? selected : null);
          }}
        />
      )}
      {empty || hunks.length === 0 || !focal ? null : !partial ? (
        <DiffBar text="">
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              view.choosePreferences({ ...preferences, hideWhitespace: false })
            }
          >
            Show whitespace to {label.toLowerCase()} hunks
          </Button>
        </DiffBar>
      ) : lines.length > 0 && !newUi ? (
        <DiffBar
          text={`${lines.length} ${lines.length === 1 ? "line" : "lines"} selected`}
        >
          <DiscardButton
            size="xs"
            disabled={discardDisabled}
            onDiscard={() => actOnLines("discard", lines, [selectionId])}
          >
            Discard {scope}
          </DiscardButton>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            id={selectionId}
            onClick={() => actOnLines(action, lines, [selectionId])}
          >
            {label} {scope}
          </Button>
        </DiffBar>
      ) : null}
    </section>
  );
}

function isInAnotherFile(focused: Element | null, region: HTMLElement | null) {
  const file = focused?.closest("article");
  return file != null && region !== null && !file.contains(region);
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

import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CommitFile } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { DiffContent } from "#web/features/file-diff/diff-content.tsx";
import { DiffDisplayControls } from "#web/features/file-diff/diff-display-controls.tsx";
import { findChange, useDiffFind } from "#web/features/file-diff/diff-find.tsx";
import { fileHunks, hunkRange } from "#web/features/file-diff/diff-lines.ts";
import { DiffLoading } from "#web/features/file-diff/diff-loading.tsx";
import {
  contentUnchanged,
  createChangeDiffModel,
} from "#web/features/file-diff/diff-model.ts";
import {
  type FilePlace,
  UnreadDiff,
} from "#web/features/file-diff/diff-stack.tsx";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import type { DiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import {
  type FileBeside,
  HunkStepper,
  useRangeReveal,
} from "#web/features/file-diff/hunk-stepper.tsx";
import {
  isInPopup,
  isReachable,
  isShortcut,
  isTyping,
} from "#web/features/shortcuts/shortcuts.tsx";
import { cn } from "#web/lib/utils.ts";

export interface SteppedHunk {
  readonly path: string | undefined;
  readonly hunk: number;
}

export default function CommitDiff({
  file,
  fileMenu,
  onFileMenuClose,
  diff,
  preferences,
  choosePreferences,
  preview,
  focus,
  searched,
  treeToggle,
  fileBeside,
  stepped: steppedOutside,
  onStepped,
  stacked,
}: {
  readonly stepped?: SteppedHunk | undefined;
  readonly onStepped?: (stepped: SteppedHunk) => void;
  readonly stacked?: FilePlace | undefined;
  readonly fileBeside?: FileBeside;
  readonly treeToggle?: ReactNode;
  readonly focus?: { readonly start: number; readonly end: number } | undefined;
  readonly searched?: string | undefined;
  readonly file: CommitFile | undefined;
  readonly fileMenu?: (() => readonly Action[]) | undefined;
  readonly onFileMenuClose?: () => void;
  readonly diff: DiffRead;
  readonly preferences: DiffPreferences;
  readonly choosePreferences: (preferences: DiffPreferences) => void;
  readonly preview: boolean;
}) {
  const region = useRef<HTMLElement>(null);
  const value = diff.value ?? null;
  const previousPath = preview ? null : (file?.previousPath ?? null);
  const restored = preview && value !== null && contentUnchanged(value);
  const { metadata, hasHiddenContext } = useMemo(
    () => createChangeDiffModel(value, previousPath),
    [value, previousPath],
  );
  const ranges = useMemo(
    () =>
      metadata === undefined
        ? []
        : fileHunks(metadata).flatMap((hunk) => hunkRange(hunk) ?? []),
    [metadata],
  );
  const focal = stacked?.active !== false;
  const [steppedHere, setSteppedHere] = useState<SteppedHunk>();
  const stepped = onStepped === undefined ? steppedHere : steppedOutside;
  const setStepped = onStepped ?? setSteppedHere;
  const loaded = value !== null && !diff.outdated && value.path === file?.path;
  const current =
    stepped !== undefined &&
    stepped.path === file?.path &&
    loaded &&
    ranges.length > 0
      ? Math.min(stepped.hunk, ranges.length - 1)
      : null;
  const range = current === null ? undefined : ranges[current];
  const hit = useMemo(
    () =>
      searched === undefined || metadata === undefined || !loaded
        ? undefined
        : findChange(metadata, searched),
    [searched, metadata, loaded],
  );
  const { reveal, onRender } = useRangeReveal();
  const revealHunk = useEffectEvent(reveal);
  useEffect(() => {
    if (range !== undefined) revealHunk(range);
  }, [range]);
  const revealHit = useEffectEvent(
    ({ line, side }: NonNullable<typeof hit>["match"]) => {
      if (current === null) reveal({ start: line, end: line, side });
    },
  );
  const chosen = stacked?.chosen !== false;
  useEffect(() => {
    if (hit !== undefined && chosen) revealHit(hit.match);
  }, [hit, chosen]);
  const { find, bar, show } = useDiffFind(metadata, diff, region, reveal);
  const position = current ?? hit?.hunk ?? null;
  const step = (by: 1 | -1) => {
    if (diff.loading) return;
    const hunk =
      position === null ? (by === 1 ? 0 : ranges.length - 1) : position + by;
    if (ranges[hunk] !== undefined)
      return setStepped({ path: file?.path, hunk });
    const beside = fileBeside?.(by);
    if (beside === undefined) return;
    beside.open();
    setStepped({
      path: beside.path,
      hunk: by === 1 ? 0 : Number.POSITIVE_INFINITY,
    });
  };
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const by = isShortcut("next", event)
      ? 1
      : isShortcut("previous", event)
        ? -1
        : undefined;
    if (
      by === undefined ||
      event.defaultPrevented ||
      (isTyping(event.target) &&
        !isFieldBeside(event.target, region.current)) ||
      isInPopup(event.target) ||
      isInOtherPane(event.target, region.current) ||
      !isReachable(region.current)
    )
      return;
    event.preventDefault();
    step(by);
  });
  useEffect(() => {
    if (!focal) return;
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [focal]);
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col bg-repository outline-none",
        stacked === undefined && "h-full min-h-0 flex-1",
      )}
      aria-label={stacked ? `Diff of ${file?.path}` : "Commit file diff"}
      aria-busy={diff.loading}
      data-findable={
        (focal && (ranges.length > 0 || diff.loading)) || undefined
      }
      ref={region}
      tabIndex={-1}
    >
      <DiffDisplayControls
        file={file && { ...file, previousPath }}
        fileMenu={fileMenu}
        onFileMenuClose={onFileMenuClose}
        filesToggle={treeToggle}
        diff={value}
        expanded={diff.expanded}
        onExpand={hasHiddenContext ? diff.expand : undefined}
        preferences={preferences}
        onPreferences={choosePreferences}
        find={bar}
        onFind={ranges.length > 0 ? show : undefined}
        region={region}
        stacked={stacked}
      >
        {ranges.length > 1 || current !== null ? (
          <HunkStepper
            count={ranges.length}
            current={position}
            fileBeside={fileBeside}
            onStep={step}
          />
        ) : null}
      </DiffDisplayControls>
      {preview ? (
        <p className="shrink-0 border-border border-b px-3 py-1.5 text-meta text-muted-foreground">
          Working tree after restore
        </p>
      ) : null}
      {diff.error ? (
        <div role="alert" className="p-3 text-body">
          {diff.error}{" "}
          <Button size="xs" variant="ghost" onClick={diff.retry}>
            Retry
          </Button>
        </div>
      ) : value ? (
        restored ? (
          <p className="p-4 text-body text-muted-foreground">
            Already in the working tree
          </p>
        ) : (
          <DiffContent
            diff={value}
            read={diff}
            previousPath={previousPath}
            metadata={metadata}
            preferences={preferences}
            find={
              find ??
              (hit && searched !== undefined
                ? {
                    query: searched,
                    current: focal ? hit.match : undefined,
                    inChanges: true,
                  }
                : undefined)
            }
            focus={focus}
            onRender={onRender}
            {...(range === undefined || find !== undefined
              ? {}
              : { selection: { range, hunk: true } })}
          />
        )
      ) : stacked !== undefined ? (
        <UnreadDiff lines={file?.lines ?? null} />
      ) : diff.loading ? (
        <DiffLoading />
      ) : (
        <p role="status" className="p-4 text-body text-muted-foreground">
          Select a file
        </p>
      )}
    </section>
  );
}

function isFieldBeside(target: EventTarget | null, region: HTMLElement | null) {
  return (
    target instanceof HTMLInputElement &&
    target.closest("search") === null &&
    target.closest("[data-diff-pane]")?.contains(region) === true
  );
}

function isInOtherPane(target: EventTarget | null, region: HTMLElement | null) {
  const pane =
    target instanceof Element ? target.closest("[data-diff-pane]") : null;
  return pane !== null && !pane.contains(region);
}

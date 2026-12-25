import { IconAlertTriangle, IconCopy, IconX } from "@tabler/icons-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type {
  RepositoryChanges,
  ViewedChange,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button, buttonVariants } from "#web/components/ui/button.tsx";
import { IconSwitch } from "#web/components/ui/icon-switch.tsx";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import { useCommands } from "#web/features/commands/commands.ts";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import { DiffLoading } from "#web/features/file-diff/diff-loading.tsx";
import { DiffPane } from "#web/features/file-diff/diff-pane.tsx";
import { DiffWorkerPool } from "#web/features/file-diff/diff-worker-pool.tsx";
import {
  fileListShare,
  useFileListWidth,
} from "#web/features/file-diff/file-list-width.ts";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import { shownPaths } from "#web/features/file-diff/file-tree.ts";
import type { FileBeside } from "#web/features/file-diff/hunk-stepper.tsx";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { usePathActions } from "#web/features/file-paths/path-actions.ts";
import { IdentityDialog } from "#web/features/git-identity/git-identity.tsx";
import {
  LargeFilesNotice,
  useLargeFiles,
} from "#web/features/large-files/large-files.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { NoticeCard } from "#web/features/notifications/notice-card.tsx";
import { PersistentNotification } from "#web/features/notifications/persistent-notification.tsx";
import { OperationHeader } from "#web/features/operation-recovery/operation-controls.tsx";
import type { HunkChoice } from "#web/features/working-changes/components/change-diff-viewer.tsx";
import { rowId } from "#web/features/working-changes/components/change-file-row.tsx";
import {
  ChangeFileTree,
  DiscardUndo,
} from "#web/features/working-changes/components/change-file-tree.tsx";
import type { StackedChange } from "#web/features/working-changes/components/change-stack.tsx";
import { CommitEditor } from "#web/features/working-changes/components/commit-editor.tsx";
import { CommitFailure } from "#web/features/working-changes/components/commit-output.tsx";
import { CommitRow } from "#web/features/working-changes/components/commit-row.tsx";
import { ConflictViewer } from "#web/features/working-changes/conflicts/conflict-viewer.tsx";
import { viewedChange } from "#web/features/working-changes/hooks/use-change-selection.ts";
import { commitDraftKey } from "#web/features/working-changes/hooks/use-commit-draft.ts";
import {
  commitSubjectId,
  useWorkingChangesView,
  type WorkingChangesTarget,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import {
  IgnoreConfirmation,
  useChangeIgnoreRule,
} from "#web/features/working-changes/ignore-paths.tsx";
import {
  changedFilesWanted,
  committedFile,
  isShowChangeInput,
} from "#web/features/working-changes/show-change.ts";
import {
  usePanelFeature,
  useShownFile,
} from "#web/features/workspace-panel/api.ts";
import type { ShownFile } from "#web/features/workspace-panel/workspace-panel-session.ts";
import { focusWasLost } from "#web/lib/focus.ts";
import { useListener } from "#web/lib/listener-bus.ts";
import { cn } from "#web/lib/utils.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

const ChangeDiffViewer = lazy(
  () =>
    import("#web/features/working-changes/components/change-diff-viewer.tsx"),
);
const ChangeStack = lazy(
  () => import("#web/features/working-changes/components/change-stack.tsx"),
);
const FolderDiff = lazy(
  () => import("#web/features/working-changes/components/folder-diff.tsx"),
);

export function WorkingChanges({
  target,
  writable,
}: {
  readonly target: WorkingChangesTarget;
  readonly writable: boolean;
}) {
  const newUi = useNewUi();
  const panel = usePanelFeature();
  const { panel: filePanel, group, onLayoutChanged } = useFileListWidth();
  const { requested } = target;
  const [typed, setTyped] = useState({ filter: "", requested });
  const filter = typed.requested === requested ? typed.filter : "";
  const setFilter = (filter: string) => setTyped({ filter, requested });
  const view = useWorkingChangesView(target, filter);
  const { checkedFiles } = view;
  const [area, setArea] = useState<"diff" | "files">("diff");
  useListener(changedFilesWanted, () => flushSync(() => setArea("files")));
  const changed = useMemo(
    () => [...(view.changes?.unstaged ?? []), ...(view.changes?.staged ?? [])],
    [view.changes],
  );
  const largeFiles = useLargeFiles(changed);
  const [hunk, setHunk] = useState<
    (HunkChoice & { readonly file: string }) | null
  >(null);
  const { selection } = view;
  const root = useRef<HTMLElement>(null);
  const resolving = view.conflicts.rows.length > 0;
  useEffect(() => {
    if (!resolving && focusWasLost()) root.current?.focus();
  }, [resolving]);
  const shown = useMemo(
    () => shownChanges(view.changes, filter),
    [view.changes, filter],
  );
  const folder =
    newUi && selection !== null && "folder" in selection ? selection : null;
  const folderKey = folder && `${folder.section}:${folder.folder}`;
  const stacked =
    folderKey === null
      ? shown
      : shown.filter(({ key }) => key.startsWith(folderKey));
  const [read, setRead] = useState<{
    readonly folder: string;
    readonly file: string;
  }>();
  const viewed: ViewedChange | null =
    folderKey === null
      ? viewedChange(selection)
      : (stacked.find(
          ({ key }) => read?.folder === folderKey && read.file === key,
        ) ??
        stacked[0] ??
        null);
  const committed = viewed
    ? committedFile(view.changes, viewed.path)
    : undefined;
  useShownFile(committed);
  const fileHistory = useFileHistoryAction();
  const blame = useBlameAction();
  const pathActions = usePathActions(target.worktreePath);
  const conflict = view.conflicts.selected;
  const openPath = viewed?.path ?? conflict?.path;
  const actionsFor = (
    path: string,
    onDisk: boolean,
    tracked: Pick<ShownFile, "path" | "deleted"> | undefined,
  ) => [
    ...fileHistory(tracked === undefined ? [] : [tracked.path]),
    ...blame(
      tracked === undefined || tracked.deleted ? [] : [tracked.path],
      null,
    ),
    ...pathActions([path], onDisk),
  ];
  const changeActions = ({
    section,
    path,
  }: ViewedChange): readonly Action[] => [
    ...actionsFor(
      path,
      view.changes?.[section].find((file) => file.path === path)?.status !==
        "D",
      committedFile(view.changes, path),
    ),
    ...(view.discardBlocked === undefined
      ? [
          {
            id: "discard",
            label: "Discard",
            enabled:
              writable &&
              !view.busy &&
              !view.loading &&
              !largeFiles.blocked([path]),
            group: "delete" as const,
            run: () =>
              void view.act(
                "discard",
                section,
                { _tag: "Files", paths: [path] },
                [rowId(section, path)],
              ),
          },
        ]
      : []),
  ];
  const openFileActions = () => {
    if (viewed !== null) return changeActions(viewed);
    if (conflict === undefined) return [];
    const onDisk = conflict.file?.kind !== "both-deleted";
    return actionsFor(conflict.path, onDisk, {
      path: conflict.path,
      deleted: !onDisk,
    });
  };
  useCommands("view", () =>
    openPath === undefined || !view.active
      ? []
      : openFileActions()
          .filter(
            ({ id }) =>
              id !== "copyPath" && id !== "openIn" && id !== "discard",
          )
          .map((action) => ({
            ...action,
            detail: fileName(openPath),
            target: `${target.worktreePath}:${openPath}`,
          })),
  );
  const file = `${viewed?.section}:${viewed?.path}`;
  const ignoreRule = useChangeIgnoreRule(view, viewed);
  const show = ({ section, path }: ViewedChange) => {
    const file = `${section}:${path}`;
    if (folderKey !== null && file.startsWith(folderKey))
      return setRead({ folder: folderKey, file });
    const { unstaged, staged } = checkedFiles.checked;
    if (unstaged.size + staged.size <= 1)
      checkedFiles.checkOnly({ section, path });
    view.select({ section, path });
  };
  const fileBeside: FileBeside = (step) => {
    const at = stacked.findIndex(
      ({ section, path }) =>
        section === viewed?.section && path === viewed.path,
    );
    const next = at < 0 ? undefined : stacked[at + step];
    return (
      next && {
        path: next.path,
        open: () => {
          show(next);
          setHunk({
            file: `${next.section}:${next.path}`,
            revision: undefined,
            index: step === 1 ? 0 : Number.POSITIVE_INFINITY,
            written: true,
          });
        },
      }
    );
  };
  const viewer = {
    act: view.act,
    ignoreRule,
    filtered: filter !== "",
    fileBeside,
    onShow: () => flushSync(() => setArea("diff")),
    hunk: hunk?.file === file ? hunk : null,
    onHunk: (next: HunkChoice | null, instead?: HunkChoice) =>
      setHunk((chosen) =>
        instead !== undefined && chosen !== instead
          ? chosen
          : next && { ...next, file },
      ),
  };
  const diff =
    selection?.section === "conflicts" ? (
      <ConflictViewer
        view={view}
        scope={{
          repositoryId: target.repositoryId,
          worktreePath: target.worktreePath,
        }}
        writable={writable}
        fileMenu={openFileActions}
      />
    ) : (
      <Suspense fallback={<DiffLoading />}>
        {!newUi && selection !== null && "folder" in selection ? (
          <FolderDiff
            key={`${selection.section}:${selection.folder}`}
            view={view}
            folder={selection}
            filter={filter}
            writable={writable}
            blocked={largeFiles.blocked}
            act={view.act}
          />
        ) : newUi && viewed !== null && stacked.length > 0 ? (
          <ChangeStack
            key={folderKey}
            view={view}
            files={stacked}
            active={file}
            onActive={show}
            writable={(path) => writable && !largeFiles.blocked([path])}
            fileMenu={changeActions}
            viewer={viewer}
          />
        ) : (
          <ChangeDiffViewer
            key={file}
            {...viewer}
            view={view}
            writable={
              writable &&
              !(viewed !== null && largeFiles.blocked([viewed.path]))
            }
            fileMenu={openFileActions}
          />
        )}
      </Suspense>
    );
  const tree = (
    <ChangeFileTree
      view={view}
      read={viewed}
      checkedFiles={checkedFiles}
      filter={filter}
      onFilter={setFilter}
      onOpen={() => {
        flushSync(() => setArea("diff"));
        if (focusWasLost()) root.current?.focus();
      }}
      writable={writable}
      act={view.act}
    />
  );
  const clean =
    newUi &&
    changed.length === 0 &&
    view.changes !== undefined &&
    view.conflicts.rows.length === 0;
  const listed = !clean && (area === "files" || (newUi && selection === null));
  const toggleFiles = () => {
    flushSync(() => setArea(listed ? "diff" : "files"));
    [
      ...(root.current?.querySelectorAll<HTMLElement>(
        "[data-files-pane-toggle]",
      ) ?? []),
    ]
      .find((toggle) => toggle.checkVisibility())
      ?.focus();
  };
  const commitBox = view.active ? "[anchor-name:--commit-box]" : undefined;
  const failure =
    view.failedCommit === undefined ? null : (
      <CommitFailure {...view.failedCommit} />
    );
  return (
    <section
      ref={root}
      id={view.rootId}
      tabIndex={-1}
      data-diff-pane
      className="@container-size/changes flex h-full min-h-0 flex-col outline-none"
      aria-label="Working changes"
      aria-busy={view.busy}
    >
      {newUi ? null : <OperationHeader scope={target} />}
      {view.active && view.amendNotice && (
        <DraftNotice
          key={view.amendNotice.head}
          title={view.amendNotice.title}
          text={view.amendNotice.message}
          dismiss={view.amendNotice.dismiss}
          commit={view.amendNotice.head.slice(0, 8)}
        />
      )}
      {view.active
        ? view.conflicts.progress.lost.map(([path, { text }]) => (
            <DraftNotice
              key={path}
              title={`${fileName(path)} was resolved elsewhere`}
              text={text}
              dismiss={() => view.conflicts.progress.setDraft(path, undefined)}
            />
          ))
        : null}
      {largeFiles.missing ? <LargeFilesNotice /> : null}
      {view.error ? (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-2 border-destructive/30 border-b bg-destructive/10 px-3 py-2 text-meta"
        >
          <span className="flex-1">{view.error}</span>
          <Button
            variant="ghost"
            size="xs"
            onClick={view.refresh}
            disabled={view.busy}
          >
            Refresh
          </Button>
        </div>
      ) : null}
      {view.identityAsked === undefined ? null : (
        <IdentityDialog
          action="Save and commit"
          onDone={view.identityAsked}
          returnFocusTo={commitSubjectId}
        />
      )}
      <IgnoreConfirmation ignore={view.ignore} busy={view.busy} />
      {newUi ? null : (
        <div className="flex shrink-0 border-border border-b px-2 py-1 @min-[35rem]/changes:hidden">
          <IconSwitch
            label="Working changes view"
            options={[
              { value: "diff", label: "Diff" },
              { value: "files", label: "Files" },
            ]}
            value={area}
            onChange={setArea}
          />
        </div>
      )}
      {newUi ? null : failure}
      {newUi ? (
        <DiffPane
          value={{
            listed,
            filtered:
              stacked.length === changed.length
                ? undefined
                : `${stacked.length}/${changed.length}`,
            toggleList: selection === null && !clean ? undefined : toggleFiles,
            expanded: panel?.expanded === true,
            expand:
              panel &&
              ((expanded) => panel.dispatch({ type: "expand", expanded })),
          }}
        >
          <ResizablePanelGroup
            orientation="horizontal"
            elementRef={group}
            onLayoutChanged={onLayoutChanged}
            className={cn(
              "min-h-0 flex-1",
              clean
                ? "[&>#change-files]:hidden! [&>[role=separator]]:hidden"
                : !listed
                  ? "@max-[40rem]/changes:[&>#change-files]:hidden!"
                  : "@max-[40rem]/changes:grid! @max-[40rem]/changes:grid-rows-[minmax(0,1fr)_auto]",
            )}
          >
            <ResizablePanel
              id="change-files"
              panelRef={filePanel}
              defaultSize={fileListShare}
              groupResizeBehavior="preserve-pixel-size"
              minSize="14rem"
              maxSize="30rem"
            >
              {tree}
            </ResizablePanel>
            <ResizableHandle
              aria-label="Resize changed-file tree"
              className="@max-[40rem]/changes:hidden"
            />
            <ResizablePanel id="change-diff" minSize="16rem">
              <div className="flex h-full min-h-0 flex-col">
                <div
                  className={cn(
                    "min-h-0 flex-1 overflow-hidden",
                    listed && "@max-[40rem]/changes:hidden",
                  )}
                >
                  {diff}
                </div>
                {failure}
                <div className={commitBox}>
                  <CommitRow view={view} writable={writable} />
                </div>
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </DiffPane>
      ) : (
        <ResizablePanelGroup
          orientation="horizontal"
          className={cn(
            "min-h-0 flex-1",
            area === "diff"
              ? "@max-[35rem]/changes:grid! @max-[35rem]/changes:grid-rows-[minmax(0,1fr)_12.25rem]"
              : "@max-[35rem]/changes:[&>#change-diff]:hidden!",
          )}
        >
          <ResizablePanel id="change-diff" minSize="16rem">
            {diff}
          </ResizablePanel>
          <ResizableHandle
            aria-label="Resize changed-file tree"
            className="@max-[35rem]/changes:hidden"
          />
          <ResizablePanel
            id="change-tree"
            defaultSize="18rem"
            groupResizeBehavior="preserve-pixel-size"
            minSize="18rem"
            maxSize="26rem"
          >
            <ResizablePanelGroup
              orientation="vertical"
              className={cn(
                "border-border @min-[35rem]/changes:border-l",
                area === "diff" &&
                  "@max-[35rem]/changes:[&>#change-files]:hidden!",
              )}
            >
              <ResizablePanel id="change-files" minSize="10rem">
                {tree}
              </ResizablePanel>
              <ResizableHandle
                aria-label="Resize commit editor"
                className={
                  area === "diff" ? "@max-[35rem]/changes:hidden" : undefined
                }
              />
              <ResizablePanel
                id="change-composer"
                className={commitBox}
                defaultSize="12.25rem"
                groupResizeBehavior="preserve-pixel-size"
                minSize="12.25rem"
                maxSize="60%"
              >
                <CommitEditor view={view} writable={writable} />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>
      )}
      {(clean || !listed) && view.discardNotice !== null ? (
        <div
          className={cn(
            "shrink-0 pt-2",
            !clean &&
              (newUi
                ? "@min-[40rem]/changes:hidden"
                : "@min-[35rem]/changes:hidden"),
          )}
        >
          <DiscardUndo view={view} />
        </div>
      ) : null}
    </section>
  );
}

function shownChanges(
  changes: RepositoryChanges | undefined,
  filter: string,
): readonly StackedChange[] {
  return (["unstaged", "staged"] as const).flatMap((section) => {
    const files = new Map(
      changes?.[section].map((file) => [file.path, file] as const),
    );
    return shownPaths([...files.values()], filter).flatMap((path) => {
      const file = files.get(path);
      return file === undefined
        ? []
        : [{ key: `${section}:${path}`, section, path, lines: file.lines }];
    });
  });
}

function DraftNotice({
  title,
  text,
  dismiss,
  commit,
}: {
  readonly title: string;
  readonly text: string;
  readonly dismiss: () => void;
  readonly commit?: string;
}) {
  const draft = commit === undefined ? "draft" : `draft for ${commit}`;
  return (
    <PersistentNotification>
      <div className="px-3 py-2.5" role="alert">
        <NoticeCard
          icon={
            <IconAlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-warning"
            />
          }
          heading={<h2 className="text-control font-medium">{title}</h2>}
          dismiss={
            <Button
              aria-label="Dismiss notification"
              size="icon-xs"
              variant="ghost"
              onClick={dismiss}
            >
              <IconX />
            </Button>
          }
          actions={
            <CopyPill
              value={text}
              label={draft}
              className={buttonVariants({ variant: "outline", size: "xs" })}
            >
              <IconCopy /> Copy {draft}
            </CopyPill>
          }
        />
      </div>
    </PersistentNotification>
  );
}

export function WorkingChangesPanel() {
  const feature = usePanelFeature();
  if (feature?.scope === undefined || feature.environment === undefined)
    return null;
  const { active, environment, scope } = feature;
  const { connected, writable } = environment;
  const { environmentId, repositoryId, worktreePath } = scope;
  return (
    <DiffWorkerPool>
      <div className="flex h-full min-h-0 flex-col">
        {connected ? null : <ConnectionStatus />}
        <div className="min-h-0 flex-1">
          <WorkingChanges
            target={{
              repositoryId,
              worktreePath,
              draftKey: commitDraftKey(
                environmentId,
                repositoryId,
                worktreePath,
              ),
              active: connected && active,
              current: connected && feature.current,
              requested: isShowChangeInput(feature.input)
                ? feature.input
                : undefined,
            }}
            writable={connected && writable}
          />
        </div>
      </div>
    </DiffWorkerPool>
  );
}

function ConnectionStatus() {
  const { status, detail } = useEnvironment().status;
  return (
    <p
      role="status"
      className="shrink-0 border-border border-b px-3 py-2 text-body text-muted-foreground"
    >
      {detail ?? status}
    </p>
  );
}

import { IconAlertTriangle, IconCopy, IconX } from "@tabler/icons-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button, buttonVariants } from "#web/components/ui/button.tsx";
import { IconSwitch } from "#web/components/ui/icon-switch.tsx";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "#web/components/ui/resizable.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import { DiffWorkerPool } from "#web/features/file-diff/diff-worker-pool.tsx";
import { IdentityDialog } from "#web/features/git-identity/git-identity.tsx";
import {
  LargeFilesNotice,
  useLargeFiles,
} from "#web/features/large-files/large-files.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { NoticeCard } from "#web/features/notifications/notice-card.tsx";
import { PersistentNotification } from "#web/features/notifications/persistent-notification.tsx";
import { OperationHeader } from "#web/features/operation-recovery/operation-controls.tsx";
import { isStashInput } from "#web/features/stashes/stashes.ts";
import type { HunkChoice } from "#web/features/working-changes/components/change-diff-viewer.tsx";
import {
  ChangeFileTree,
  DiscardUndo,
} from "#web/features/working-changes/components/change-file-tree.tsx";
import { CommitEditor } from "#web/features/working-changes/components/commit-editor.tsx";
import { CommitFailure } from "#web/features/working-changes/components/commit-output.tsx";
import { CommitRow } from "#web/features/working-changes/components/commit-row.tsx";
import { ConflictViewer } from "#web/features/working-changes/conflicts/conflict-viewer.tsx";
import { viewedChange } from "#web/features/working-changes/hooks/use-change-selection.ts";
import {
  commitSubjectId,
  useWorkingChangesView,
  type WorkingChangesTarget,
  type WorkingChangesView,
} from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import {
  IgnoreConfirmation,
  useChangeIgnoreRule,
} from "#web/features/working-changes/ignore-paths.tsx";
import {
  committedFile,
  isShowChangeInput,
} from "#web/features/working-changes/show-change.ts";
import {
  usePanelFeature,
  useShownFile,
} from "#web/features/workspace-panel/api.ts";
import { LazyPanel } from "#web/features/workspace-panel/components/lazy-panel.tsx";
import { focusWasLost, useRefocus } from "#web/lib/focus.ts";
import { cn } from "#web/lib/utils.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

const ChangeDiffViewer = lazy(
  () =>
    import("#web/features/working-changes/components/change-diff-viewer.tsx"),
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
  const { requested } = target;
  const [typed, setTyped] = useState({ filter: "", requested });
  const filter = typed.requested === requested ? typed.filter : "";
  const setFilter = (filter: string) => setTyped({ filter, requested });
  const view = useWorkingChangesView(target, filter);
  const [area, setArea] = useState<"diff" | "files">("diff");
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
  const viewed = viewedChange(selection);
  useShownFile(viewed ? committedFile(view.changes, viewed.path) : undefined);
  const file = `${viewed?.section}:${viewed?.path}`;
  const ignoreRule = useChangeIgnoreRule(view, viewed);
  const diff =
    selection?.section === "conflicts" ? (
      <ConflictViewer
        view={view}
        scope={{
          repositoryId: target.repositoryId,
          worktreePath: target.worktreePath,
        }}
        writable={writable}
      />
    ) : (
      <Suspense
        fallback={
          <p className="p-4 text-meta text-muted-foreground">
            Loading diff viewer…
          </p>
        }
      >
        {selection !== null && "folder" in selection ? (
          <FolderDiff
            key={`${selection.section}:${selection.folder}`}
            view={view}
            folder={selection}
            filter={filter}
            writable={writable}
            blocked={largeFiles.blocked}
            act={view.act}
          />
        ) : (
          <ChangeDiffViewer
            key={file}
            view={view}
            writable={
              writable &&
              !(viewed !== null && largeFiles.blocked([viewed.path]))
            }
            act={view.act}
            ignoreRule={ignoreRule}
            filtered={filter !== ""}
            hunk={hunk?.file === file ? hunk : null}
            onHunk={(next, instead) =>
              setHunk((chosen) =>
                instead !== undefined && chosen !== instead
                  ? chosen
                  : next && { ...next, file },
              )
            }
          />
        )}
      </Suspense>
    );
  const tree = (
    <ChangeFileTree
      view={view}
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
      className="@container-size/changes flex h-full min-h-0 flex-col outline-none"
      aria-label="Working changes"
      aria-busy={view.busy}
    >
      <OperationHeader scope={target} />
      {view.active && view.amendNotice && (
        <AmendNotice key={view.amendNotice.head} {...view.amendNotice} />
      )}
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
      {newUi ? null : failure}
      {newUi ? (
        <ResizablePanelGroup
          orientation="horizontal"
          className={cn(
            "min-h-0 flex-1",
            area === "diff"
              ? "@max-[35rem]/changes:[&>#change-files]:hidden!"
              : "@max-[35rem]/changes:grid! @max-[35rem]/changes:grid-rows-[minmax(0,1fr)_auto]",
          )}
        >
          <ResizablePanel
            id="change-files"
            defaultSize="18rem"
            groupResizeBehavior="preserve-pixel-size"
            minSize="14rem"
            maxSize="30rem"
          >
            {tree}
          </ResizablePanel>
          <ResizableHandle
            aria-label="Resize changed-file tree"
            className="@max-[35rem]/changes:hidden"
          />
          <ResizablePanel id="change-diff" minSize="16rem">
            <div className="flex h-full min-h-0 flex-col">
              <div
                className={cn(
                  "min-h-0 flex-1 overflow-hidden",
                  area === "files" && "@max-[35rem]/changes:hidden",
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
      {area === "diff" && view.discardNotice !== null ? (
        <div className="shrink-0 pt-2 @min-[35rem]/changes:hidden">
          <DiscardUndo notice={view.discardNotice} />
        </div>
      ) : null}
    </section>
  );
}

function AmendNotice({
  title,
  head,
  message,
  dismiss,
}: NonNullable<WorkingChangesView["amendNotice"]>) {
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
          body={
            <p className="mt-1 text-body text-muted-foreground">
              Your draft for <code>{head.slice(0, 8)}</code> is saved.
            </p>
          }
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
              value={message}
              label="draft"
              className={buttonVariants({ variant: "outline", size: "xs" })}
            >
              <IconCopy /> Copy draft
            </CopyPill>
          }
        />
      </div>
    </PersistentNotification>
  );
}

const StashPanel = lazy(() =>
  import("#web/features/stashes/stash-panel.tsx").then((module) => ({
    default: module.StashPanel,
  })),
);

export function WorkingChangesPanel() {
  const feature = usePanelFeature();
  const panel = useRef<HTMLDivElement>(null);
  const previewing = isStashInput(feature?.input);
  useRefocus(previewing, () => panel.current?.focus());
  if (feature?.scope === undefined || feature.environment === undefined)
    return null;
  const { active, environment, scope } = feature;
  const { connected, writable } = environment;
  const { environmentId, repositoryId, worktreePath } = scope;
  return (
    <DiffWorkerPool>
      <div className="flex h-full min-h-0 flex-col">
        {connected ? null : <ConnectionStatus />}
        <div
          className="relative min-h-0 flex-1 outline-none"
          ref={panel}
          tabIndex={-1}
        >
          {previewing ? (
            <div className="absolute inset-0 flex flex-col">
              <OperationHeader scope={scope} />
              <div className="min-h-0 flex-1">
                <LazyPanel>
                  <StashPanel
                    onClose={() =>
                      feature.dispatch({
                        type: "input",
                        kind: "changes",
                        input: undefined,
                      })
                    }
                  />
                </LazyPanel>
              </div>
            </div>
          ) : null}
          <div
            className={cn("absolute inset-0", previewing && "invisible")}
            inert={previewing}
          >
            <WorkingChanges
              target={{
                repositoryId,
                worktreePath,
                draftKey: JSON.stringify([
                  environmentId,
                  repositoryId,
                  worktreePath,
                ]),
                active: connected && active && !previewing,
                requested: isShowChangeInput(feature.input)
                  ? feature.input
                  : undefined,
              }}
              writable={connected && writable}
            />
          </div>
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

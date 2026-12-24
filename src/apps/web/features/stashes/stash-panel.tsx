import { IconChevronDown, IconX } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import {
  RepositoryStashesApi,
  type StashContents,
} from "#contracts/repository-stashes/repository-stashes.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { ToolbarButton } from "#web/components/ui/toolbar-button.tsx";
import { CommitFiles } from "#web/features/commit-inspection/commit-files.tsx";
import { DiffWorkerPool } from "#web/features/file-diff/diff-worker-pool.tsx";
import { useDiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { useDiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { StashDropConfirmation } from "#web/features/stashes/stash-sidebar.tsx";
import {
  isStashInput,
  useStashApplied,
  useStashCommands,
  useStashList,
} from "#web/features/stashes/stashes.ts";
import {
  usePanelFeature,
  useShownFile,
} from "#web/features/workspace-panel/api.ts";
import { ageLabel, useNow } from "#web/lib/age-label.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";

const CommitDiff = lazy(
  () => import("#web/features/commit-inspection/commit-diff.tsx"),
);

export function StashPanel({ onClose }: { readonly onClose?: () => void }) {
  const now = useNow();
  const feature = usePanelFeature();
  const scope = feature?.scope;
  const oid = isStashInput(feature?.input) ? feature.input.oid : undefined;
  const stashes = useStashList(scope);
  const stash = stashes?.find((candidate) => candidate.oid === oid);
  const commands = useStashCommands();
  const shown = useRef<string>(undefined);
  const close = useEffectEvent(
    onClose ?? (() => feature?.dispatch({ type: "close", tab: "stash" })),
  );
  useStashApplied(scope, () => onClose?.());
  const gone = stashes !== undefined && stash === undefined;
  useEffect(() => {
    if (!gone) shown.current = oid;
    else if (shown.current === oid && oid !== undefined) close();
  }, [gone, oid]);
  const enabled =
    feature?.active !== false && feature?.environment?.connected === true;
  const contents = useEnvironmentQuery(
    RepositoryStashesApi.contents,
    scope === undefined || oid === undefined || stash === undefined
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          oid,
        },
    { changes: "none", enabled },
  );
  const closeButton =
    onClose === undefined ? null : (
      <Button
        aria-label="Close stash"
        className="ml-auto"
        onClick={onClose}
        size="icon-xs"
        variant="ghost"
      >
        <IconX aria-hidden="true" />
      </Button>
    );
  if (oid === undefined || stash === undefined)
    return (
      <div className="flex items-start p-4">
        <p role="status" className="text-body text-muted-foreground">
          {oid === undefined
            ? "Select a stash in the sidebar."
            : gone
              ? "This stash no longer exists."
              : "Loading stash…"}
        </p>
        {closeButton}
      </div>
    );
  return (
    <section aria-label="Stash" className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-border border-b px-4 py-3 text-meta">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 break-words text-heading font-medium">
            {stash.name}
          </h2>
          {closeButton}
        </div>
        <p className="mt-2 flex flex-wrap gap-x-3 text-muted-foreground">
          {stash.branch === null ? null : (
            <span>
              From{" "}
              <span className="wrap-anywhere font-mono text-badge">
                {stash.branch}
              </span>
            </span>
          )}
          <span>{ageLabel(stash.recordedAt, now)}</span>
        </p>
        <div className="mt-2 -ml-2 flex flex-wrap gap-1">
          {commands.actionsFor(stash).map((action) => (
            <StashButton action={action} key={action.id} />
          ))}
        </div>
      </header>
      <StashDropConfirmation commands={commands} />
      {contents.isError ? (
        <p role="alert" className="p-3 text-body">
          {describeFailure(contents.error)}
        </p>
      ) : contents.data === undefined ? (
        <p role="status" className="p-4 text-body text-muted-foreground">
          Loading stash…
        </p>
      ) : (
        <DiffWorkerPool>
          {contents.data.truncated ? (
            <p role="status" className="p-3 text-meta text-muted-foreground">
              The changed-file list is too large to show in full.
            </p>
          ) : null}
          <StashFiles key={oid} contents={contents.data} oid={oid} />
        </DiffWorkerPool>
      )}
    </section>
  );
}

function StashButton({ action }: { readonly action: Action }) {
  if (action.submenu === undefined)
    return (
      <ToolbarButton
        disabled={!action.enabled}
        focusableWhenDisabled
        onClick={action.run}
      >
        {action.label}
      </ToolbarButton>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!action.enabled}
        render={<ToolbarButton focusableWhenDisabled />}
      >
        {action.label}
        <IconChevronDown aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-max">
        {action.submenu.actions.map((choice) => (
          <DropdownMenuItem
            disabled={!choice.enabled}
            key={choice.id}
            onClick={choice.run}
          >
            {choice.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StashFiles({
  contents,
  oid,
}: {
  readonly contents: StashContents;
  readonly oid: string;
}) {
  const scope = usePanelFeature()?.scope;
  const [selected, setSelected] = useState(contents.files[0]?.path ?? null);
  const fileHistory = useFileHistoryAction();
  const [preferences, choosePreferences] = useDiffPreferences();
  const file = contents.files.find((candidate) => candidate.path === selected);
  useShownFile(
    file === undefined || file.untracked || file.status === "A"
      ? undefined
      : { path: file.previousPath ?? file.path, revision: contents.base },
  );
  const diff = useDiffRead(
    CommitInspectionApi.inspectDiff,
    scope === undefined || file === undefined
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          path: file.path,
          ...(file.untracked && contents.untracked !== null
            ? { oid: contents.untracked }
            : { oid, parentOid: contents.base }),
          ...(file.previousPath === null
            ? {}
            : { previousPath: file.previousPath }),
        },
    { changes: "none" },
  );
  if (contents.files.length === 0)
    return (
      <p className="p-4 text-body text-muted-foreground">No file changes.</p>
    );
  return (
    <CommitFiles
      files={contents.files}
      path={selected}
      select={setSelected}
      actionsFor={(paths) => fileHistory(paths)}
      preferences={preferences}
      choosePreferences={choosePreferences}
    >
      {(treeToggle) => (
        <Suspense
          fallback={
            <p className="p-4 text-body text-muted-foreground">
              Loading diff viewer…
            </p>
          }
        >
          <CommitDiff
            file={contents.files.find((file) => file.path === selected)}
            diff={diff}
            preview={false}
            preferences={preferences}
            choosePreferences={choosePreferences}
            treeToggle={treeToggle}
          />
        </Suspense>
      )}
    </CommitFiles>
  );
}

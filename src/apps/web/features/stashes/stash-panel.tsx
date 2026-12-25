import { IconChevronDown } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import {
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import {
  CommitInspectionApi,
  type InspectCommitDiff,
} from "#contracts/commit-inspection/commit-inspection.contract.ts";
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
import { CommitFiles } from "#web/features/commit-inspection/commit-files.tsx";
import { DiffLoading } from "#web/features/file-diff/diff-loading.tsx";
import { DiffWorkerPool } from "#web/features/file-diff/diff-worker-pool.tsx";
import { useDiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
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

const CommitDiffs = lazy(
  () => import("#web/features/commit-inspection/commit-diffs.tsx"),
);

export function StashPanel() {
  const now = useNow();
  const feature = usePanelFeature();
  const scope = feature?.scope;
  const oid = isStashInput(feature?.input) ? feature.input.oid : undefined;
  const stashes = useStashList(scope);
  const stash = stashes?.find((candidate) => candidate.oid === oid);
  const commands = useStashCommands();
  const blockedId = useId();
  const shown = useRef<string>(undefined);
  const close = useEffectEvent(() =>
    feature?.dispatch({ type: "close", tab: "stash" }),
  );
  const newUi = useNewUi();
  useStashApplied(scope, () => {
    if (newUi && feature?.active)
      feature.dispatch({ type: "open", kind: "changes" });
  });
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
  if (oid === undefined || stash === undefined)
    return (
      <p role="status" className="p-4 text-body text-muted-foreground">
        {oid === undefined
          ? "Select a stash"
          : gone
            ? "This stash no longer exists."
            : "Loading stash…"}
      </p>
    );
  const actions = commands.actionsFor(stash);
  const blocked = actions
    .flatMap((action) => action.submenu?.actions ?? [action])
    .find(({ group, reason }) => group !== "delete" && reason)?.reason;
  const header = (
    <header className="shrink-0 border-border border-b px-3 py-2 text-meta in-data-lone-tab:pt-2.5 in-data-lone-tab:pr-4.5">
      <div className="flex items-start gap-2 in-data-lone-tab:pr-6 [&>div]:-my-0.5">
        <h2 className="min-w-0 flex-1 break-words text-control font-semibold">
          {stash.name}
        </h2>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {blocked === undefined ? null : (
            <span
              className="mr-1.5 text-muted-foreground"
              id={blockedId}
              role="status"
            >
              {blocked}
            </span>
          )}
          {actions.map((action, index) => (
            <StashButton
              action={action}
              describedBy={
                action.group === "delete" || blocked === undefined
                  ? undefined
                  : blockedId
              }
              key={action.id}
              variant={
                action.group === "delete"
                  ? "remove"
                  : index === 0
                    ? "outline"
                    : "ghost"
              }
            />
          ))}
        </div>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-1 text-muted-foreground">
        {stash.branch === null ? null : (
          <span>
            From <span className="wrap-anywhere">{stash.branch}</span> ·
          </span>
        )}
        <span>{ageLabel(stash.recordedAt, now)}</span>
      </p>
    </header>
  );
  const framed = newUi && (contents.data?.files.length ?? 0) > 0;
  return (
    <section aria-label="Stash" className="flex h-full min-h-0 flex-col">
      {framed ? null : header}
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
              Not all files shown
            </p>
          ) : null}
          <StashFiles
            key={oid}
            contents={contents.data}
            header={framed ? header : undefined}
            oid={oid}
          />
        </DiffWorkerPool>
      )}
    </section>
  );
}

function StashButton({
  action,
  describedBy,
  variant,
}: {
  readonly action: Action;
  readonly describedBy: string | undefined;
  readonly variant: "outline" | "ghost" | "remove";
}) {
  if (action.submenu === undefined)
    return (
      <Button
        aria-describedby={describedBy}
        className={variant === "remove" ? "ml-2" : undefined}
        disabled={!action.enabled}
        focusableWhenDisabled
        onClick={action.run}
        size="xs"
        variant={variant}
      >
        {action.label}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-describedby={describedBy}
        disabled={!action.enabled}
        render={<Button focusableWhenDisabled size="xs" variant={variant} />}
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
  header,
  oid,
}: {
  readonly header: ReactNode;
  readonly contents: StashContents;
  readonly oid: string;
}) {
  const scope = usePanelFeature()?.scope;
  const [selected, setSelected] = useState(contents.files[0]?.path ?? null);
  const fileHistory = useFileHistoryAction();
  const [preferences, choosePreferences] = useDiffPreferences();
  const file = contents.files.find((candidate) => candidate.path === selected);
  const committed = (path: string | undefined) => {
    const found = contents.files.find((candidate) => candidate.path === path);
    return found === undefined || found.untracked || found.status === "A"
      ? undefined
      : { path: found.previousPath ?? found.path, revision: contents.base };
  };
  const historyOf = (path: string | undefined) => {
    const before = committed(path);
    return before === undefined
      ? []
      : fileHistory([before.path], before.revision);
  };
  useShownFile(committed(file?.path));
  const untracked = new Set(
    contents.files.flatMap(({ path, untracked }) => (untracked ? [path] : [])),
  );
  if (scope === undefined) return null;
  if (contents.files.length === 0)
    return (
      <p className="p-4 text-body text-muted-foreground">No file changes.</p>
    );
  return (
    <CommitFiles
      files={contents.files}
      header={header}
      path={selected}
      select={setSelected}
      actionsFor={(paths) => (paths.length === 1 ? historyOf(paths[0]) : [])}
      preferences={preferences}
      choosePreferences={choosePreferences}
    >
      {(shown) => (
        <Suspense fallback={<DiffLoading />}>
          <CommitDiffs
            {...shown}
            files={contents.files}
            path={selected}
            source={{
              route: CommitInspectionApi.inspectDiff,
              inputFor: ({ path, previousPath }): InspectCommitDiff => ({
                repositoryId: scope.repositoryId,
                worktreePath: scope.worktreePath,
                path,
                ...(untracked.has(path) && contents.untracked !== null
                  ? { oid: contents.untracked }
                  : { oid, parentOid: contents.base }),
                ...(previousPath === null ? {} : { previousPath }),
              }),
              enabled: true,
            }}
            menuFor={({ path }) => committed(path) && (() => historyOf(path))}
            preferences={preferences}
            choosePreferences={choosePreferences}
          />
        </Suspense>
      )}
    </CommitFiles>
  );
}

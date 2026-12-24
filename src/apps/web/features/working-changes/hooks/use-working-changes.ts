import { skipToken } from "@tanstack/react-query";
import { useEffect, useEffectEvent } from "react";
import {
  type ChangesScope,
  type ChangesWritten,
  type ReadChangeDiff,
  type RepositoryChanges,
  RepositoryChangesApi,
  TakenFromCommit,
  type ViewedChange,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { useDiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { splitConflicts } from "#web/features/working-changes/conflicts/use-conflicts.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  answer,
  type CommandTarget,
  useCommand,
} from "#web/platform/query/use-command.ts";
import type { Store } from "#web/platform/store/store.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";

function changesScope({
  repositoryId,
  worktreePath,
  amend,
}: ChangesScope): ChangesScope {
  return { repositoryId, worktreePath, amend };
}

function changeDiffInput(
  scope: ChangesScope,
  { section, path }: ViewedChange,
  changes: RepositoryChanges | undefined,
): ReadChangeDiff | undefined {
  const file = changes?.[section].find((file) => file.path === path);
  return (
    file && {
      ...changesScope(scope),
      section,
      path,
      previousPath: file.previousPath,
    }
  );
}

const refreshMilliseconds = 10_000;

export function useWorkingChanges(
  scope: ChangesScope,
  enabled: boolean,
  refresh: "poll" | "focus" = "poll",
) {
  return useEnvironmentQuery(RepositoryChangesApi.read, changesScope(scope), {
    enabled,
    changes: "index",
    staleTime: 0,
    ...(refresh === "poll" ? { refetchInterval: refreshMilliseconds } : {}),
    refetchOnWindowFocus: true,
    keepPrevious: true,
  });
}

export type Amend =
  | { readonly on: false }
  | {
      readonly on: true;
      readonly at?: Pick<RepositoryChanges, "head" | "checkout">;
    };

export const amendOff: Amend = { on: false };

const takenFromCommit = new Map<string, Store<TakenFromCommit | null>>();

export function takenFromCommitStore(worktreeKey: string) {
  const existing = takenFromCommit.get(worktreeKey);
  if (existing !== undefined) return existing;
  const store = createStoredStore(
    `rebase:amend-taken:v1:${worktreeKey}`,
    TakenFromCommit.nullable().catch(null).parse,
  );
  takenFromCommit.set(worktreeKey, store);
  return store;
}

export function useAmendHead(
  amend: Amend,
  setAmend: (amend: Amend) => void,
  settled: RepositoryChanges | undefined,
  headMoved: (sameCommit: boolean) => void,
) {
  useEffect(() => {
    if (!amend.on || settled === undefined) return;
    const { head, checkout } = settled;
    if (amend.at === undefined) setAmend({ on: true, at: { head, checkout } });
    else if (head !== amend.at.head || checkout !== amend.at.checkout)
      headMoved(head === amend.at.head);
  }, [amend, settled, setAmend, headMoved]);
}

const seenOperations = new Map<string, number>();

export function useStagedOperation(
  target: CommandTarget,
  onStarted: () => void,
) {
  const { latest } = useCommand(RepositoryOperationsApi.start, { target });
  const result = latest?.result;
  const startedAt =
    result?._tag === "Ok" &&
    (result.value.outcome === "Staged" || result.value.outcome === "Stopped")
      ? latest?.submittedAt
      : undefined;
  const worktree = JSON.stringify(target);
  const started = useEffectEvent(onStarted);
  useEffect(() => {
    if (startedAt === undefined || seenOperations.get(worktree) === startedAt)
      return;
    seenOperations.set(worktree, startedAt);
    started();
  }, [worktree, startedAt]);
}

export function useChangeDiff(
  scope: ChangesScope,
  viewed: ViewedChange | null,
  changes: RepositoryChanges | undefined,
  enabled: boolean,
) {
  const input = viewed && changeDiffInput(scope, viewed, changes);
  return useDiffRead(RepositoryChangesApi.diff, input ?? skipToken, {
    enabled,
    changes: "none",
    gcTime: 60_000,
    keepPrevious: "version",
    ...(changes === undefined ? {} : { version: changes.revision }),
  });
}

type WrittenScope = ChangesScope & { readonly viewed?: ViewedChange };

export function useChangeActions(target: CommandTarget) {
  const mutate = useCommand(RepositoryChangesApi.mutate, {
    target,
    changes: "Index",
    answers: (written, input) => changesAnswers(input, written),
  });
  const commit = useCommand(RepositoryChangesApi.commit, {
    target,
    answers: (written, input) =>
      changesAnswers({ ...input, amend: false }, written),
  });
  const undoDiscard = useCommand(RepositoryChangesApi.undoDiscard, {
    target,
    changes: "Index",
    answers: (written, input) => changesAnswers(input, written),
  });
  const leaveAmend = useCommand(RepositoryChangesApi.leaveAmend, {
    target,
    changes: "Index",
    answers: (written, input) =>
      changesAnswers({ ...input, amend: false }, written),
  });
  const ignore = useCommand(RepositoryChangesApi.ignore, {
    target,
    changes: "Index",
    answers: (written, input) => changesAnswers(input, written),
  });
  return {
    mutate,
    commit,
    undoDiscard,
    leaveAmend,
    ignore,
    busy:
      mutate.running ||
      commit.running ||
      undoDiscard.running ||
      leaveAmend.running ||
      ignore.running,
  };
}

function changesAnswers(scope: WrittenScope, written: ChangesWritten) {
  const changes = answer(
    RepositoryChangesApi.read,
    changesScope(scope),
    written.changes,
  );
  const input =
    scope.viewed && changeDiffInput(scope, scope.viewed, written.changes);
  if (input === undefined || written.diff === null) return [changes];
  return [
    changes,
    answer(
      RepositoryChangesApi.diff,
      input,
      written.diff,
      written.changes.revision,
    ),
  ];
}

export interface UncommittedChanges {
  readonly head: string | null;
  readonly unstaged: number;
  readonly staged: number;
}

export function useUncommittedChanges(): UncommittedChanges | undefined {
  const scope = useRepositoryScope();
  const read = useWorkingChanges(
    {
      repositoryId: scope?.repositoryId ?? "",
      worktreePath: scope?.worktreePath ?? "",
      amend: false,
    },
    scope !== undefined,
    "focus",
  );
  const { changes, conflicted } = splitConflicts(read.data);
  if (
    scope === undefined ||
    read.isPlaceholderData ||
    changes === undefined ||
    changes.unstaged.length + changes.staged.length + conflicted.length === 0
  )
    return undefined;
  return {
    head: changes.head,
    unstaged: changes.unstaged.length,
    staged: changes.staged.length,
  };
}

export function useChangedFileCount() {
  const scope = useRepositoryScope();
  const { data, isPlaceholderData } = useWorkingChanges(
    {
      repositoryId: scope?.repositoryId ?? "",
      worktreePath: scope?.worktreePath ?? "",
      amend: false,
    },
    scope !== undefined,
    "focus",
  );
  if (data === undefined || isPlaceholderData) return 0;
  const paths = new Set(data.unstaged.map(({ path }) => path));
  for (const { path } of data.staged) paths.add(path);
  return paths.size;
}

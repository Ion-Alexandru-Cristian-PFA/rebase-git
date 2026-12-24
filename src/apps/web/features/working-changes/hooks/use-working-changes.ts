import { skipToken } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  type ChangesScope,
  type ChangesWritten,
  type ReadChangeDiff,
  type RepositoryChanges,
  RepositoryChangesApi,
  type ViewedChange,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryReflogApi } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { useDiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { useOperation } from "#web/features/operation-recovery/use-operation.ts";
import { splitConflicts } from "#web/features/working-changes/conflicts/use-conflicts.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  answer,
  type CommandTarget,
  useCommand,
} from "#web/platform/query/use-command.ts";
import { useStoredStore } from "#web/platform/store/stored-store.ts";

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

export function useAmendHead(
  amend: Amend,
  setAmend: (amend: Amend) => void,
  settled: RepositoryChanges | undefined,
  headMoved: (sameCommit: boolean) => void,
) {
  useEffect(() => {
    if (settled === undefined) return;
    const { head, checkout, amending } = settled;
    const at = amend.on ? amend.at : undefined;
    if (head === at?.head && checkout === at.checkout) return;
    if (amending || (amend.on && at === undefined))
      setAmend({ on: true, at: { head, checkout } });
    else if (at !== undefined) headMoved(head === at.head);
  }, [amend, settled, setAmend, headMoved]);
}

export function useEditStop(
  target: CommandTarget | undefined,
  key: string,
  settled: RepositoryChanges | undefined,
  startAmend: () => void,
) {
  const editing = useOperation(target).data?.editing ?? null;
  const [offered, setOffered] = useState<string | null>(null);
  const declined = useStoredStore(`rebase:edit-stop:v1:${key}`, decodeHead);
  const at = settled?.head === editing ? editing : null;
  useEffect(() => {
    if (at === null || at === offered || at === declined.getSnapshot()) return;
    setOffered(at);
    startAmend();
  }, [at, declined, offered, startAmend]);
  return {
    offered,
    decline: () => {
      if (editing !== null) declined.set(editing);
    },
  };
}

function decodeHead(saved: unknown) {
  return typeof saved === "string" ? saved : null;
}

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
  const seen = useRef(startedAt);
  const started = useEffectEvent(onStarted);
  useEffect(() => {
    if (startedAt === undefined || startedAt === seen.current) return;
    seen.current = startedAt;
    started();
  }, [startedAt]);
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

export function useChangeActions(
  target: CommandTarget,
  onCommitOutput: (line: string) => void,
) {
  const mutate = useCommand(RepositoryChangesApi.mutate, {
    target,
    changes: "Index",
    answers: (written, input) => changesAnswers(input, written),
  });
  const commit = useCommand(RepositoryChangesApi.commit, {
    target,
    output: onCommitOutput,
    answers: (written, input) =>
      changesAnswers({ ...input, amend: false }, written),
  });
  const undoCommit = useCommand(RepositoryReflogApi.reset, { target });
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
    undoCommit,
    undoDiscard,
    leaveAmend,
    ignore,
    busy:
      mutate.running ||
      commit.running ||
      undoCommit.running ||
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

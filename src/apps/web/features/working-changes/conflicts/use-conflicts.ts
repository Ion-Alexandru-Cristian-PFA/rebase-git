import { skipToken } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type {
  ChangedFile,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type ConflictDocument,
  type ConflictFailure,
  type ConflictFile,
  type ConflictList,
  RepositoryConflictsApi,
  type WholeFileChoice,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import {
  describeFailure,
  type RequestFailure,
  rejection,
} from "#web/platform/query/request-failure.ts";
import {
  answer,
  type CommandResult,
  useCommand,
} from "#web/platform/query/use-command.ts";

type ConflictRequestFailure = RequestFailure<
  ConflictFailure | RepositoryRejected
>;

export interface ConflictRow {
  readonly path: string;
  readonly file: ConflictFile | undefined;
}

interface ConflictActionOptions {
  readonly revision: (path: string) => string | undefined;
  readonly onResolved: (path: string, list: ConflictList) => void;
}

export interface ConflictEdit {
  readonly line: number;
  readonly count: number;
  readonly text: string;
}

export interface MergeProgress {
  readonly total: number;
  readonly revision: string;
  readonly steps: readonly ConflictEdit[];
}

const fresh = {
  changes: "index",
  staleTime: 0,
  refetchOnWindowFocus: true,
} as const;

export function useConflictList(scope: WorktreeScope | null, enabled = true) {
  return useEnvironmentQuery(
    RepositoryConflictsApi.list,
    scope === null ? skipToken : conflictScope(scope),
    { ...fresh, enabled },
  );
}

export function splitConflicts(changes: RepositoryChanges | undefined) {
  if (changes === undefined) return { changes, conflicted: [] };
  const conflicted = [
    ...new Set(
      [...changes.unstaged, ...changes.staged]
        .filter(isConflicted)
        .map((file) => file.path),
    ),
  ];
  if (conflicted.length === 0) return { changes, conflicted };
  return {
    changes: {
      ...changes,
      unstaged: changes.unstaged.filter((file) => !isConflicted(file)),
      staged: changes.staged.filter((file) => !isConflicted(file)),
    },
    conflicted,
  };
}

export function conflictReason(
  failure: ConflictRequestFailure | null | undefined,
): ConflictFailure["reason"] | null {
  const rejected = rejection(failure);
  return rejected?._tag === "ConflictFailed" ? rejected.reason : null;
}

export function wholeFileOnly(failure: ConflictRequestFailure | null) {
  const reason = conflictReason(failure);
  return reason === "Unsupported" || reason === "TooLarge";
}

export function useConflictActions(
  scope: WorktreeScope,
  { revision, onResolved }: ConflictActionOptions,
) {
  const options = {
    target: scope,
    answers: (list: ConflictList, input: WorktreeScope) => [
      answer(RepositoryConflictsApi.list, conflictScope(input), list),
    ],
  };
  const stage = useCommand(RepositoryConflictsApi.stage, options);
  const choose = useCommand(RepositoryConflictsApi.choose, options);
  const [markers, setMarkers] = useState<{
    readonly path: string;
    readonly revision: string;
  } | null>(null);
  const errorToast = useErrorToast();
  const settled = (
    path: string,
    result: CommandResult<
      typeof RepositoryConflictsApi.stage | typeof RepositoryConflictsApi.choose
    >,
  ) => {
    if (result._tag === "Ok") onResolved(path, result.value);
    else errorToast.failure("resolveConflict", result);
  };
  const input = (path: string) => {
    const current = revision(path);
    return current === undefined ? undefined : { path, revision: current };
  };
  const cancel = () => setMarkers(null);
  return {
    busy: stage.running || choose.running,
    confirming:
      markers !== null && revision(markers.path) === markers.revision
        ? markers.path
        : null,
    resolve: async (path: string, allowMarkers: boolean) => {
      const request = input(path);
      if (request === undefined) return;
      cancel();
      const result = await stage.run({ ...request, allowMarkers });
      const markersRemain =
        result._tag !== "Ok" && conflictReason(result) === "Markers";
      if (!allowMarkers && markersRemain) setMarkers(request);
      else settled(path, result);
    },
    choose: async (path: string, choice: WholeFileChoice) => {
      const request = input(path);
      if (request === undefined) return;
      cancel();
      settled(path, await choose.run({ ...request, choice }));
    },
    cancel,
  };
}

export function useMergeProgress(
  conflicted: readonly string[],
  document: ConflictDocument | undefined,
) {
  const [files, setFiles] = useState<ReadonlyMap<string, MergeProgress>>(
    new Map(),
  );
  const open = [...files].filter(([path]) => conflicted.includes(path));
  if (open.length < files.size) setFiles(new Map(open));
  const shown = document?.file;
  const past = shown && files.get(shown.path);
  if (
    shown !== undefined &&
    conflicted.includes(shown.path) &&
    shown.openRegions > (past?.total ?? 0)
  )
    setFiles(
      new Map(open).set(shown.path, {
        revision: shown.revision,
        steps: [],
        ...past,
        total: shown.openRegions,
      }),
    );
  return {
    of: (path: string) => files.get(path),
    record: (
      path: string,
      revision: string,
      steps: (past: MergeProgress | undefined) => readonly ConflictEdit[],
    ) =>
      setFiles((current) => {
        const past = current.get(path);
        return new Map(current).set(path, {
          total: past?.total ?? 0,
          revision,
          steps: steps(past),
        });
      }),
  };
}

export function useConflicts(
  scope: WorktreeScope,
  conflicted: readonly string[],
  selected: string | null,
  advance: (from: string, to: string) => void,
  active: boolean,
) {
  const list = useConflictList(conflicted.length > 0 ? scope : null, active);
  const rows = useMemo(
    () => conflictRows(conflicted, list.data),
    [conflicted, list.data],
  );
  const document = useEnvironmentQuery(
    RepositoryConflictsApi.document,
    selected !== null && conflicted.includes(selected)
      ? { ...conflictScope(scope), path: selected }
      : skipToken,
    { ...fresh, enabled: active },
  );
  const progress = useMergeProgress(conflicted, document.data);
  const showNext = (path: string, left: ConflictList) => {
    const after = conflicted.indexOf(path) + 1;
    const next = conflictRows(
      [...conflicted.slice(after), ...conflicted.slice(0, after)],
      left,
    ).find(({ file }) => file !== undefined);
    if (next !== undefined) advance(path, next.path);
  };
  const actions = useConflictActions(scope, {
    revision: (path) => rows.find((row) => row.path === path)?.file?.revision,
    onResolved: showNext,
  });
  const documentOnlyWhole = wholeFileOnly(document.error);
  const outdated =
    documentOnlyWhole &&
    !list.isFetching &&
    rows.find(({ path }) => path === selected)?.file?.revision !==
      document.data?.file.revision;
  return {
    ...actions,
    progress,
    showNext,
    rows,
    sides: list.data?.sides,
    document: outdated ? undefined : document.data,
    wholeFileOnly: documentOnlyWhole,
    documentProblem:
      document.error === null ||
      conflictReason(document.error) === "Unsupported"
        ? null
        : describeFailure(document.error),
    problem: list.error === null ? null : describeFailure(list.error),
    refresh: () => {
      if (list.isError) void list.refetch();
      if (document.isError) void document.refetch();
    },
  };
}

function conflictScope({
  repositoryId,
  worktreePath,
}: WorktreeScope): WorktreeScope {
  return { repositoryId, worktreePath };
}

function conflictRows(
  conflicted: readonly string[],
  list: ConflictList | undefined,
): readonly ConflictRow[] {
  const files = new Map(list?.files.map((file) => [file.path, file]));
  return conflicted.map((path) => ({ path, file: files.get(path) }));
}

function isConflicted(file: ChangedFile) {
  return file.status === "U";
}

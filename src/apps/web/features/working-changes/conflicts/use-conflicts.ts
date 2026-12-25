import { skipToken } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import type { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type {
  ChangedFile,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type ConflictFailure,
  type ConflictFile,
  type ConflictList,
  type ConflictRename,
  type RenameChoice,
  RepositoryConflictsApi,
  type ResolvedConflict,
  type WholeFileChoice,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useOperation } from "#web/features/operation-recovery/use-operation.ts";
import { useMergeProgress } from "#web/features/working-changes/conflicts/use-merge-progress.ts";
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
  readonly rename: ConflictRename | undefined;
}

interface ConflictVisit {
  readonly path: string;
  readonly direction: 1 | -1;
  readonly focus: boolean;
}

interface ConflictActionOptions {
  readonly revision: (path: string) => string | undefined;
  readonly onResolved: (path: string, list: ConflictList) => void;
}

const noneResolved: ConflictList["resolved"] = [];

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
  const chooseRename = useCommand(RepositoryConflictsApi.chooseRename, options);
  const restore = useCommand(RepositoryConflictsApi.restore, options);
  const [markers, setMarkers] = useState<{
    readonly path: string;
    readonly revision: string;
  } | null>(null);
  const errorToast = useErrorToast();
  const settled = (
    path: string,
    result: CommandResult<
      | typeof RepositoryConflictsApi.stage
      | typeof RepositoryConflictsApi.choose
      | typeof RepositoryConflictsApi.chooseRename
    >,
  ) => {
    errorToast.failure("resolveConflict", result);
    if (result._tag === "Ok") onResolved(path, result.value);
  };
  const input = (path: string) => {
    const current = revision(path);
    return current === undefined ? undefined : { path, revision: current };
  };
  const cancel = () => setMarkers(null);
  return {
    busy:
      stage.running ||
      choose.running ||
      chooseRename.running ||
      restore.running,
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
    choose: async (paths: readonly string[], choice: WholeFileChoice) => {
      const files = paths.flatMap((path) => input(path) ?? []);
      const last = files.at(-1);
      if (last === undefined) return;
      cancel();
      settled(last.path, await choose.run({ files, choice }));
    },
    chooseRename: async (
      { from: path, revision }: ConflictRename,
      choice: RenameChoice,
    ) => settled(path, await chooseRename.run({ path, revision, choice })),
    restore: async (file: ResolvedConflict) => {
      const result = await restore.run(file);
      errorToast.failure("restoreConflict", result);
      return result._tag === "Ok";
    },
    cancel,
  };
}

export function useConflicts(
  scope: WorktreeScope,
  conflicted: readonly string[],
  selected: string | null,
  show: (path: string, from?: string) => void,
  active: boolean,
  visible: (path: string) => boolean,
) {
  const operation = useOperation(active ? scope : undefined).data;
  const paused = operation !== undefined && operation.kind !== "idle";
  const list = useConflictList(
    conflicted.length > 0 || paused ? scope : null,
    active,
  );
  const [restored, setRestored] = useState<string>();
  if (restored !== undefined && conflicted.includes(restored)) {
    setRestored(undefined);
    show(restored);
  }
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
  const progress = useMergeProgress(conflicted, document.data, paused);
  const showNext = (path: string, left: ConflictList) => {
    const rename = rows.find((row) => row.path === path)?.rename;
    const after = conflicted.indexOf(path) + 1;
    const next = conflictRows(
      [
        ...(rename === undefined ? [] : [rename.current, rename.incoming]),
        ...conflicted.slice(after),
        ...conflicted.slice(0, after),
      ].filter(visible),
      left,
    ).find(({ file }) => file !== undefined);
    if (next !== undefined) show(next.path, path);
  };
  const visiting = useRef<ConflictVisit>(undefined);
  const beside = (path: string, direction: 1 | -1) => {
    const from = rows.findIndex((row) => row.path === path);
    const others = [...rows.slice(from + 1), ...rows.slice(0, from)];
    return (direction === 1 ? others : others.reverse()).find(
      ({ path, file }) =>
        visible(path) && file !== undefined && file.openRegions > 0,
    )?.path;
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
    restore: async (file: ResolvedConflict) => {
      if (await actions.restore(file)) setRestored(file.path);
    },
    resolved: list.data?.resolved ?? noneResolved,
    selected: rows.find(
      ({ path, rename }) =>
        path === selected ||
        (rename !== undefined &&
          (rename.current === selected || rename.incoming === selected)),
    ),
    progress,
    beside,
    visit: (from: string, direction: 1 | -1, focus: boolean) => {
      const path = beside(from, direction);
      if (path === undefined) return;
      visiting.current = { path, direction, focus };
      show(path);
    },
    arrive: (path: string) => {
      const visit = visiting.current;
      visiting.current = undefined;
      return visit?.path === path ? visit : undefined;
    },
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
  const renames = new Map(list?.renames.map((rename) => [rename.from, rename]));
  const renamed = new Set(
    list?.renames.flatMap(({ current, incoming }) => [current, incoming]),
  );
  return conflicted
    .filter((path) => !renamed.has(path))
    .map((path) => ({
      path,
      file: files.get(path),
      rename: renames.get(path),
    }));
}

function isConflicted(file: ChangedFile) {
  return file.status === "U";
}

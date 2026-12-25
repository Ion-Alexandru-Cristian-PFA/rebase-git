import { useCallback, useId, useMemo, useState } from "react";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type {
  ChangeSection,
  ChangeSelection,
  ChangesScope,
  ChangesWritten,
  MutateChanges,
  RepositoryChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { comparePaths, fileFilter } from "#web/features/file-diff/file-tree.ts";
import { useDiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  useOperationInProgress,
  useUndoMove,
} from "#web/features/operation-recovery/use-operation.ts";
import {
  savedStashes,
  useStashApplied,
} from "#web/features/stashes/stashes.ts";
import {
  splitConflicts,
  useConflicts,
} from "#web/features/working-changes/conflicts/use-conflicts.ts";
import { useCheckedFiles } from "#web/features/working-changes/hooks/use-change-row-selection.ts";
import {
  inFolder,
  type SelectedChange,
  useChangeSelection,
  viewedChange,
} from "#web/features/working-changes/hooks/use-change-selection.ts";
import {
  checkedOutBranch,
  useCommitDraft,
} from "#web/features/working-changes/hooks/use-commit-draft.ts";
import {
  discardTitle,
  useDiscardUndo,
} from "#web/features/working-changes/hooks/use-discard-undo.ts";
import {
  type Amend,
  amendOff,
  useAmendHead,
  useChangeActions,
  useChangeDiff,
  useEditStop,
  useStagedOperation,
  useWorkingChanges,
} from "#web/features/working-changes/hooks/use-working-changes.ts";
import { useIgnorePaths } from "#web/features/working-changes/ignore-paths.tsx";
import type { ShowChangeInput } from "#web/features/working-changes/show-change.ts";
import { useLostFocus } from "#web/lib/focus.ts";
import { useListener } from "#web/lib/listener-bus.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import {
  describeFailure,
  rejection,
} from "#web/platform/query/request-failure.ts";
import type { CommandResult } from "#web/platform/query/use-command.ts";

export const commitSubjectId = "commit-subject";

const headMovedMessage = "Amend stopped because HEAD changed";

export interface WorkingChangesTarget {
  readonly repositoryId: string;
  readonly worktreePath: string;
  readonly draftKey: string;
  readonly active: boolean;
  readonly current: boolean;
  readonly requested?: ShowChangeInput | undefined;
}

export type ChangeAction = (
  action: MutateChanges["action"],
  section: ChangeSection,
  selection: ChangeSelection,
  focusNext: readonly string[],
) => Promise<ChangesWritten | undefined>;

export function useWorkingChangesView(
  {
    repositoryId,
    worktreePath,
    draftKey,
    active,
    current: inWorktree,
    requested,
  }: WorkingChangesTarget,
  filter: string,
) {
  const [amend, setAmend] = useState<Amend>(amendOff);
  const startAmend = useCallback(() => setAmend({ on: true }), []);
  const errorToast = useErrorToast();
  const newUi = useNewUi();
  const statusToast = useStatusToast();
  const { requests } = useEnvironment();
  const undoMove = useUndoMove();
  const scope: ChangesScope = { repositoryId, worktreePath, amend: amend.on };
  const read = useWorkingChanges(scope, active);
  const shown = useMemo(() => inPathOrder(read.data), [read.data]);
  const changes = read.isPlaceholderData ? undefined : shown.changes;
  const checkedFiles = useCheckedFiles(changes, requested);
  const [selection, select] = useChangeSelection(
    shown.changes,
    shown.conflicted,
    filter,
    checkedFiles.checked,
    changes === undefined ? undefined : requested,
  );
  const diff = useChangeDiff(scope, viewedChange(selection), changes, active);
  const conflicts = useConflicts(
    { repositoryId, worktreePath },
    shown.conflicted,
    selection?.section === "conflicts" ? selection.path : null,
    (path, from) =>
      select((current) =>
        from === undefined ||
        (current !== null && "path" in current && current.path === from)
          ? { section: "conflicts", path }
          : current,
      ),
    active,
    fileFilter(filter),
  );
  const [preferences, choosePreferences] = useDiffPreferences();
  const [output, setOutput] = useState("");
  const actions = useChangeActions({ repositoryId, worktreePath }, setOutput);
  const [identityAsked, setIdentityAsked] =
    useState<(saved: boolean) => void>();
  const [dismissedAt, setDismissedAt] = useState<number>();
  const settled = active && !read.isFetching && !read.isError && !actions.busy;
  const draft = useCommitDraft(
    draftKey,
    amend.on ? amend.at?.head : undefined,
    changes,
    shown.changes?.checkout,
    settled,
  );
  const stageFirst = useStageFirst(
    amend.on ? undefined : changes,
    chosenPaths(
      newUi,
      filter,
      selection,
      checkedFiles.checked.unstaged,
      changes,
    ),
  );
  const endAmend = () => {
    setAmend(amendOff);
    draft.stopAmend();
  };
  const leaveAmend = async () => {
    if (shown.changes?.amending) {
      const result = await actions.leaveAmend.run({
        ...viewing(selection),
        revision: shown.changes.revision,
      });
      errorToast.failure("leaveAmend", result);
      if (result._tag !== "Ok") return;
    }
    endAmend();
  };
  useStagedOperation({ repositoryId, worktreePath }, endAmend);
  const editStop = useEditStop(
    active ? { repositoryId, worktreePath } : undefined,
    draftKey,
    settled && !amend.on ? changes : undefined,
    startAmend,
  );
  useAmendHead(amend, setAmend, settled ? changes : undefined, (sameCommit) => {
    const offered = amend.on && amend.at?.head === editStop.offered;
    if (!offered && (sameCommit || !draft.edited()))
      statusToast.warning("commit", headMovedMessage);
    setAmend(amendOff);
  });
  const loading = changes === undefined || (amend.on && amend.at === undefined);
  const busy = actions.busy || conflicts.busy;
  const rootId = useId();
  const focusAfter = useLostFocus(busy);
  const moveLostFocus = (candidates: readonly string[]) =>
    focusAfter([...candidates, rootId]);
  const discardBlocked = useOperationInProgress();
  const discardUndo = useDiscardUndo(
    draftKey,
    shown.changes,
    async (discard) => {
      const result = await actions.undoDiscard.run({
        amend: scope.amend,
        ...viewing(selection),
        discarded: discard.discarded,
      });
      if (result._tag === "Ok" && !active)
        statusToast.success("undoDiscard", discardTitle("Restored", discard));
      else errorToast.failure("undoDiscard", result);
      moveLostFocus([]);
      if (result._tag === "Ok") return "Restored";
      const failure = rejection(result);
      if (failure?._tag !== "ChangesFailed" || failure.reason === "Stale")
        return "Failed";
      return failure.reason === "Gone" ? "Gone" : "Changed";
    },
    inWorktree,
    discardBlocked,
  );
  useListener(savedStashes, () => {
    if (inWorktree) discardUndo.otherWrite();
  });
  useStashApplied({ repositoryId, worktreePath }, discardUndo.otherWrite);
  const ignore = useIgnorePaths(
    actions.ignore,
    { amend: scope.amend, ...viewing(selection) },
    discardUndo.otherWrite,
  );
  const begin = (): RepositoryChanges | undefined => {
    if (changes === undefined || busy || loading) return undefined;
    return changes;
  };

  const act: ChangeAction = async (action, section, selected, focusNext) => {
    const current = begin();
    if (current === undefined) return undefined;
    const paths = selectedPaths(current, section, selected);
    const result = await actions.mutate.run({
      amend: scope.amend,
      ...viewing(selection),
      revision: current.revision,
      action,
      section,
      selection: selected,
    });
    moveLostFocus(focusNext);
    errorToast.failure(action, result);
    if (result._tag !== "Ok") return undefined;
    const { discarded, changes } = result.value;
    if (discarded === null) discardUndo.otherWrite();
    else
      discardUndo.add(
        { discarded, paths, lines: selected._tag === "Lines" },
        changes.head,
      );
    return result.value;
  };

  const undoCommit = (
    { head, checkout }: Pick<RepositoryChanges, "head" | "checkout">,
    to: string,
    restoreDraft: (() => void) | undefined,
  ) => {
    if (head === null) return;
    undoMove(
      { branch: checkedOutBranch(checkout), from: head, to },
      "soft",
      () => {
        restoreDraft?.();
        if (amend.on) setAmend({ on: true });
        document.getElementById(commitSubjectId)?.focus();
      },
    );
  };

  const committed = (
    from: RepositoryChanges,
    head: string,
    message: string,
  ) => {
    const restoreDraft = draft.clear(message);
    setAmend(amendOff);
    statusToast.success(
      "commit",
      `${amend.on ? "Amended" : "Committed"} ${head.slice(0, 8)}`,
      from.head === null
        ? undefined
        : () => undoCommit(from, head, restoreDraft),
    );
  };

  const committedMessage = (oid: string) =>
    requests(CommitInspectionApi.messages, {
      repositoryId,
      worktreePath,
      oids: [oid],
    }).then(
      ([landed]) => landed?.message.trim(),
      () => undefined,
    );

  const commit = async (): Promise<string | undefined> => {
    const current = begin();
    if (current === undefined || (amend.on && amend.at?.head !== current.head))
      return undefined;
    setOutput("");
    const message = draft.message();
    const result = await actions.commit.run({
      amend: scope.amend,
      ...viewing(selection),
      revision: current.revision,
      message,
    });
    moveLostFocus([commitSubjectId]);
    if (result._tag === "Cancelled") {
      const { data: now } = await read.refetch();
      if (
        now?.head &&
        now.head !== current.head &&
        checkedOutBranch(now.checkout) === checkedOutBranch(current.checkout) &&
        (await committedMessage(now.head)) === message.trim()
      )
        committed(current, now.head, message);
      return undefined;
    }
    const rejected = rejectedBecause(result);
    if (rejected === "IdentityMissing") {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      setIdentityAsked(() => resolve);
      const saved = await promise;
      setIdentityAsked(undefined);
      return saved ? commit() : undefined;
    }
    if (rejected === "GitFailed") statusToast.close("commit");
    else errorToast.failure("commit", result);
    if (result._tag !== "Ok" || result.value.changes.head === null)
      return undefined;
    committed(current, result.value.changes.head, message);
    return result.value.changes.head;
  };
  const latestCommit = actions.commit.latest;
  const failedCommit =
    latestCommit?.result !== undefined &&
    latestCommit.submittedAt !== dismissedAt &&
    rejectedBecause(latestCommit.result) === "GitFailed"
      ? {
          output: describeOutput(latestCommit.result),
          dismiss: () => setDismissedAt(latestCommit.submittedAt),
        }
      : undefined;

  return {
    checkedFiles,
    rootId,
    changes: shown.changes,
    conflicts,
    diff,
    selection,
    select,
    preferences,
    choosePreferences,
    amend: amend.on,
    toggleAmend: (on: boolean) => {
      if (!on) {
        if (busy) return;
        editStop.decline();
        void leaveAmend();
      } else if (begin() !== undefined) startAmend();
    },
    draft: draft.text,
    leftDraft: draft.left && {
      on: draft.left.on,
      use: () => {
        draft.left?.use();
        document.getElementById(commitSubjectId)?.focus();
      },
    },
    stageFirst,
    busy,
    committing: actions.commit.running
      ? { output, cancel: actions.commit.cancel }
      : undefined,
    failedCommit,
    identityAsked,
    loading,
    discardBlocked,
    discardNotice: discardUndo.notice && {
      ...discardUndo.notice,
      dismiss: () => {
        discardUndo.notice?.dismiss();
        moveLostFocus([]);
      },
    },
    amendNotice: draft.notice && {
      ...draft.notice,
      title: headMovedMessage,
    },
    error:
      conflicts.problem ??
      (read.isError ? describeFailure(read.error) : null) ??
      (newUi ? null : diff.error),
    refresh: () => {
      void read.refetch();
      if (diff.error) diff.retry();
      conflicts.refresh();
    },
    act,
    commit,
    ignore,
    scope,
    active,
  };
}

export type WorkingChangesView = ReturnType<typeof useWorkingChangesView>;

type CommitResult = CommandResult<typeof RepositoryChangesApi.commit>;

function chosenPaths(
  newUi: boolean,
  filter: string,
  selection: SelectedChange | null,
  checked: ReadonlySet<string>,
  changes: RepositoryChanges | undefined,
) {
  const shows = fileFilter(filter);
  const chosen = (path: string) => checked.has(path) && shows(path);
  if (
    newUi &&
    checked.size > 1 &&
    changes?.unstaged.some(({ path }) => chosen(path))
  )
    return chosen;
  if (newUi && selection?.section === "unstaged" && "folder" in selection)
    return (path: string) => inFolder(selection.folder, path) && shows(path);
  return shows;
}

function useStageFirst(
  changes: RepositoryChanges | undefined,
  shows: (path: string) => boolean,
) {
  const [seen, setSeen] = useState({ changes, emptied: false });
  if (changes !== undefined && changes !== seen.changes) {
    const { changes: before } = seen;
    const emptied =
      changes.staged.length === 0 &&
      changes.unstaged.length > 0 &&
      (seen.emptied ||
        (before !== undefined &&
          before.staged.length > 0 &&
          before.head === changes.head));
    setSeen({ changes, emptied });
  }
  if (changes === undefined || changes.staged.length > 0) return undefined;
  const { unstaged } = changes;
  const shown = unstaged.filter(({ path }) => shows(path));
  return seen.emptied || shown.length < unstaged.length ? shown : undefined;
}

function rejectedBecause(result: CommitResult) {
  const failure = result._tag === "Ok" ? undefined : rejection(result);
  return failure?._tag === "RepositoryRejected" ? failure.reason : undefined;
}

function describeOutput(result: CommitResult) {
  return result._tag === "Rejected" ? result.failure.detail : "";
}

function inPathOrder(read: RepositoryChanges | undefined) {
  const { changes, conflicted } = splitConflicts(read);
  return {
    changes: changes && {
      ...changes,
      unstaged: changes.unstaged.toSorted(comparePaths),
      staged: changes.staged.toSorted(comparePaths),
    },
    conflicted,
  };
}

function viewing(selection: SelectedChange | null) {
  const viewed = viewedChange(selection);
  return viewed === null ? {} : { viewed };
}

function selectedPaths(
  changes: RepositoryChanges,
  section: ChangeSection,
  selection: ChangeSelection,
) {
  if (selection._tag === "All")
    return changes[section].map((file) => file.path);
  return selection._tag === "Files" ? selection.paths : [selection.path];
}

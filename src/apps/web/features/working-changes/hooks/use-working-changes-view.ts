import { useId, useMemo, useState } from "react";
import type {
  ChangeSection,
  ChangeSelection,
  ChangesScope,
  ChangesWritten,
  MutateChanges,
  RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { useDiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useOperationInProgress } from "#web/features/operation-recovery/use-operation.ts";
import {
  splitConflicts,
  useConflicts,
} from "#web/features/working-changes/conflicts/use-conflicts.ts";
import {
  type SelectedChange,
  useChangeSelection,
  viewedChange,
} from "#web/features/working-changes/hooks/use-change-selection.ts";
import { useCommitDraft } from "#web/features/working-changes/hooks/use-commit-draft.ts";
import { useDiscardUndo } from "#web/features/working-changes/hooks/use-discard-undo.ts";
import {
  type Amend,
  amendOff,
  takenFromCommitStore,
  useAmendHead,
  useChangeActions,
  useChangeDiff,
  useStagedOperation,
  useWorkingChanges,
} from "#web/features/working-changes/hooks/use-working-changes.ts";
import { useIgnorePaths } from "#web/features/working-changes/ignore-paths.tsx";
import type { ShowChangeInput } from "#web/features/working-changes/show-change.ts";
import { useLostFocus } from "#web/lib/focus.ts";
import {
  describeFailure,
  rejection,
} from "#web/platform/query/request-failure.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export const commitSubjectId = "commit-subject";

const headMovedMessage = "Amend stopped because HEAD changed";

export interface WorkingChangesTarget {
  readonly repositoryId: string;
  readonly worktreePath: string;
  readonly draftKey: string;
  readonly active: boolean;
  readonly requested?: ShowChangeInput | undefined;
}

export type ChangeAction = (
  action: MutateChanges["action"],
  section: ChangeSection,
  selection: ChangeSelection,
  focusNext: readonly string[],
) => Promise<ChangesWritten | undefined>;

export function useWorkingChangesView({
  repositoryId,
  worktreePath,
  draftKey,
  active,
  requested,
}: WorkingChangesTarget) {
  const takenFromCommit = takenFromCommitStore(draftKey);
  const taken = useStore(takenFromCommit);
  const [chosenAmend, setAmend] = useState<Amend>(amendOff);
  const amend: Amend = taken === null ? chosenAmend : { on: true, at: taken };
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const scope: ChangesScope = { repositoryId, worktreePath, amend: amend.on };
  const read = useWorkingChanges(scope, active);
  const shown = useMemo(() => splitConflicts(read.data), [read.data]);
  const changes = read.isPlaceholderData ? undefined : shown.changes;
  const [selection, select] = useChangeSelection(
    shown.changes,
    shown.conflicted,
    changes === undefined ? undefined : requested,
  );
  const diff = useChangeDiff(scope, viewedChange(selection), changes, active);
  const conflicts = useConflicts(
    { repositoryId, worktreePath },
    shown.conflicted,
    selection?.section === "conflicts" ? selection.path : null,
    (from, to) =>
      select((current) =>
        current !== null && "path" in current && current.path === from
          ? { section: "conflicts", path: to }
          : current,
      ),
    active,
  );
  const [preferences, choosePreferences] = useDiffPreferences();
  const actions = useChangeActions({ repositoryId, worktreePath });
  const settled = active && !read.isFetching && !read.isError && !actions.busy;
  const draft = useCommitDraft(
    draftKey,
    amend.on ? amend.at?.head : undefined,
    changes,
    settled,
  );
  const stopAmend = () => {
    takenFromCommit.set(null);
    setAmend(amendOff);
  };
  const takenSoFar = () => {
    const taken = takenFromCommit.getSnapshot();
    return taken === null ? {} : { taken };
  };
  const leaveAmend = async () => {
    if (taken !== null) {
      const result = await actions.leaveAmend.run({
        ...viewing(selection),
        taken,
      });
      if (result._tag !== "Ok") {
        errorToast.failure("leaveAmend", result);
        return false;
      }
    }
    stopAmend();
    return true;
  };
  const endAmend = async () => {
    if (await leaveAmend()) draft.stopAmend();
  };
  useAmendHead(amend, setAmend, settled ? changes : undefined, (sameCommit) => {
    if (sameCommit || !draft.edited())
      statusToast.warning("commit", headMovedMessage);
    stopAmend();
  });
  useStagedOperation({ repositoryId, worktreePath }, () => void endAmend());
  const loading = changes === undefined || (amend.on && amend.at === undefined);
  const busy = actions.busy || conflicts.busy;
  const rootId = useId();
  const focusAfter = useLostFocus(busy);
  const moveLostFocus = (candidates: readonly string[]) =>
    focusAfter([...candidates, rootId]);
  const discardBlocked = useOperationInProgress();
  const ignore = useIgnorePaths(actions.ignore, {
    amend: scope.amend,
    ...viewing(selection),
  });
  const discardUndo = useDiscardUndo(
    draftKey,
    shown.changes?.checkout,
    async (discarded) => {
      const result = await actions.undoDiscard.run({
        amend: scope.amend,
        ...viewing(selection),
        ...takenSoFar(),
        discarded,
      });
      errorToast.failure("undoDiscard", result);
      if (result._tag === "Ok") {
        takenFromCommit.set(result.value.taken);
        return "Restored";
      }
      const failure = rejection(result);
      return failure?._tag === "ChangesFailed" && failure.reason !== "Stale"
        ? "Changed"
        : "Failed";
    },
    active,
    discardBlocked,
  );
  const begin = (): RepositoryChanges | undefined => {
    if (changes === undefined || busy || loading) return undefined;
    return changes;
  };

  const act: ChangeAction = async (action, section, selected, focusNext) => {
    const current = begin();
    if (current === undefined) return undefined;
    if (amend.on) setAmend(amend);
    const paths = selectedPaths(current, section, selected);
    const result = await actions.mutate.run({
      amend: scope.amend,
      ...viewing(selection),
      revision: current.revision,
      action,
      section,
      selection: selected,
      ...takenSoFar(),
    });
    moveLostFocus(focusNext);
    if (result._tag !== "Ok") {
      errorToast.failure(action, result);
      return undefined;
    }
    takenFromCommit.set(result.value.taken);
    const { discarded } = result.value;
    if (discarded !== null)
      discardUndo.add({
        discarded,
        paths,
        lines: selected._tag === "Lines",
      });
    return result.value;
  };

  const commit = async () => {
    const current = begin();
    if (current === undefined || (amend.on && amend.at?.head !== current.head))
      return undefined;
    const result = await actions.commit.run({
      amend: scope.amend,
      ...viewing(selection),
      revision: current.revision,
      message: draft.message(),
    });
    moveLostFocus([commitSubjectId]);
    if (result._tag !== "Ok") {
      errorToast.failure("commit", result);
      return undefined;
    }
    statusToast.close("commit");
    draft.clear();
    stopAmend();
    return result.value.changes.head;
  };

  return {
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
        if (!busy) void endAmend();
      } else if (begin() !== undefined) setAmend({ on: true });
    },
    draft: draft.text,
    busy,
    committing: actions.commit.running,
    loading,
    discardBlocked,
    discardNotice: discardUndo.notice,
    amendNotice: draft.notice && {
      ...draft.notice,
      title: headMovedMessage,
    },
    error:
      conflicts.problem ??
      (read.isError ? describeFailure(read.error) : null) ??
      diff.error,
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

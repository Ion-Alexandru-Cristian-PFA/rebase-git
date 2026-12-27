import { skipToken } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  type BranchDeletion,
  RepositoryBranchesApi,
  type RestoreRepositoryBranches,
  type UnmergedBranch,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import type {
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type DeletedTag,
  RepositoryTagsApi,
} from "#contracts/repository-refs/repository-tags.contract.ts";
import type { StillApplies } from "#web/features/notifications/notification-stack.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { undoStack } from "#web/features/notifications/undo-stack.ts";
import {
  type RefKind,
  refFailureMessages,
  refKinds,
} from "#web/features/refs/ref-kinds.ts";
import { mainWorktreePath } from "#web/features/refs/repository-refs.ts";
import type { WorktreeRemoval } from "#web/features/worktrees/worktree-removal.tsx";
import { focusWasLost } from "#web/lib/focus.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

type Targeted<Ref> = Ref & { readonly target: string };

export interface BranchTarget {
  readonly local?: Targeted<LocalBranch>;
  readonly remote?: Targeted<RemoteBranch>;
}

type BranchesDeletion = Extract<RefDeletion, { kind: "branch" }>;

export type RefDeletion =
  | {
      readonly kind: "branch";
      readonly branches: readonly BranchTarget[];
    }
  | {
      readonly kind: "tag";
      readonly tags: readonly DeletedTag[];
      readonly local: boolean;
      readonly remote?: string;
    };

interface PendingDeletion {
  readonly deletion: RefDeletion;
  readonly busy: boolean;
  readonly unmerged?: readonly UnmergedBranch[];
}

type DeletedBranch = RestoreRepositoryBranches["branches"][number];

const useDeletedBranches = undoStack<readonly DeletedBranch[]>("restoreBranch");

export function useRefDeletion({
  refs,
  focusTree,
  reveal,
  removeWorktree,
}: {
  readonly refs: RepositoryRefs | undefined;
  readonly removeWorktree: WorktreeRemoval["remove"];
  readonly focusTree: () => void;
  readonly reveal: (kind: RefKind, name: string) => void;
}) {
  const scope = useRepositoryScope();
  const target = scope && {
    repositoryId: scope.repositoryId,
    worktreePath: (refs && mainWorktreePath(refs)) ?? scope.worktreePath,
  };
  const restore = useCommand(RepositoryBranchesApi.restore, { target });
  const deletes = {
    branch: useCommand(RepositoryBranchesApi.delete, { target }),
    tag: useCommand(RepositoryTagsApi.delete, { target }),
  };
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const [pending, setPendingState] = useState<PendingDeletion>();
  const asked =
    pending?.deletion.kind === "branch" && pending.unmerged === undefined
      ? pending.deletion
      : undefined;
  const preview = useEnvironmentQuery(
    RepositoryBranchesApi.unmerged,
    asked === undefined || target === undefined
      ? skipToken
      : {
          ...target,
          branches: asked.branches.map(branchDeletionInput),
        },
    { changes: "refs", enabled: pending?.busy !== true },
  );
  const checking =
    asked !== undefined && preview.data === undefined && preview.isFetching;
  const unmerged =
    pending?.unmerged ?? (asked === undefined ? undefined : preview.data);
  const latestPending = useRef(pending);
  const setPending = (next: PendingDeletion | undefined) => {
    latestPending.current = next;
    setPendingState(next);
  };

  const settle = () => {
    setPending(undefined);
    if (
      focusWasLost() ||
      document.activeElement?.closest("[role=alertdialog]") != null
    )
      focusTree();
  };

  const remove = async (
    deletion: RefDeletion,
    reviewed?: readonly UnmergedBranch[],
  ) => {
    const next =
      deletion.kind === "tag"
        ? await removeTags(deletion)
        : await removeBranches(deletion, reviewed);
    if (next !== undefined) {
      setPending(next);
      return;
    }
    const current = latestPending.current;
    if (current !== undefined && current.deletion !== deletion) return;
    settle();
  };

  const removeWithWorktree = (
    deletion: RefDeletion,
    reviewed?: readonly UnmergedBranch[],
  ) => {
    const worktree = refs && linkedWorktree(refs, deletion);
    if (worktree === undefined) {
      if (pending?.deletion === deletion)
        setPending({ ...pending, busy: true });
      void remove(deletion, reviewed);
      return;
    }
    settle();
    removeWorktree(worktree, () => void remove(deletion, reviewed));
  };

  const removeTags = async ({
    kind: _,
    ...request
  }: Extract<RefDeletion, { kind: "tag" }>) => {
    const result = await deletes.tag.run(request);
    const messages = refFailureMessages(request.tags[0]?.name ?? "");
    if (result._tag !== "Ok") {
      errorToast.failure("deleteTag", result, messages);
      return undefined;
    }
    const { deleted, failure } = result.value;
    if (failure !== undefined)
      errorToast.failure("deleteTag", { _tag: "Rejected", failure }, messages);
    else
      statusToast.success(
        "deleteTag",
        `Deleted ${deleted.length === 1 ? deleted[0] : `${deleted.length} tags`}`,
      );
    return undefined;
  };

  const removeBranches = async (
    deletion: BranchesDeletion,
    reviewed: readonly UnmergedBranch[] | undefined,
  ): Promise<PendingDeletion | undefined> => {
    const result = await deletes.branch.run({
      branches: deletion.branches.map(branchDeletionInput),
      force: !confirmsFirst(deletion),
      ...(reviewed === undefined
        ? {}
        : {
            reviewed: reviewed.map(({ branch, count }) => ({ branch, count })),
          }),
    });
    const [first] = deletion.branches;
    const messages = refFailureMessages(
      first === undefined ? "" : branchLabel(first),
    );
    if (result._tag !== "Ok") {
      errorToast.failure("deleteBranch", result, messages);
      return undefined;
    }
    const { deleted, settings, unmerged, failure } = result.value;
    const among = (list: readonly BranchDeletion[]) =>
      deletion.branches.filter((branch) =>
        list.some((other) => sameBranch(branchDeletionInput(branch), other)),
      );
    const removed = among(deleted);
    if (failure !== undefined)
      errorToast.failure(
        "deleteBranch",
        { _tag: "Rejected", failure },
        messages,
      );
    const recoverable = removed.flatMap(({ local, remote }) =>
      local === undefined || remote !== undefined
        ? []
        : [
            {
              name: local.name,
              target: local.target,
              entries:
                settings.find(({ name }) => name === local.name)?.entries ?? [],
            },
          ],
    );
    if (recoverable.length > 0)
      deletions.push(
        recoverable,
        deletedTitle(recoverable.map(({ name }) => name)),
        someMissing(recoverable),
      );
    const gone = removed.filter(({ remote }) => remote !== undefined);
    if (gone.length > 0 && failure === undefined)
      statusToast.success("deleteBranch", deletedTitle(gone.map(branchLabel)));
    const kept = among(unmerged.map(({ branch }) => branch));
    return kept.length === 0
      ? undefined
      : {
          deletion: { kind: "branch", branches: kept },
          busy: false,
          unmerged,
        };
  };

  const deletions = useDeletedBranches((branches) => void undo(branches));
  const undo = async (branches: readonly DeletedBranch[]) => {
    if (!restore.canRun) return deletions.offer();
    const result = await restore.run({ branches });
    if (result._tag === "Cancelled") return deletions.offer();
    if (result._tag !== "Ok") {
      errorToast.show(
        "restoreBranch",
        describeFailure(result, refFailureMessages("")),
        { label: "Retry", run: () => void undo(branches) },
        someMissing(branches),
        true,
      );
      return;
    }
    const { taken } = result.value;
    const first = branches.find(({ name }) => !taken.includes(name));
    if (first !== undefined) reveal("branch", first.name);
    if (taken.length > 0)
      errorToast.show(
        "branchTaken",
        `${taken.join(", ")} ${taken.length === 1 ? "already exists" : "already exist"}.`,
      );
    deletions.settle(branches);
  };

  return {
    pending:
      pending === undefined ? undefined : { ...pending, checking, unmerged },
    cancel: settle,
    request: (deletion: RefDeletion) => {
      if (confirmsFirst(deletion)) setPending({ deletion, busy: false });
      else if (deletes[deletion.kind].canRun) removeWithWorktree(deletion);
    },
    confirm: () => {
      if (pending === undefined || pending.busy) return;
      if (!deletes[pending.deletion.kind].canRun) {
        settle();
        return;
      }
      removeWithWorktree(pending.deletion, unmerged);
    },
  };
}

function linkedWorktree(refs: RepositoryRefs, deletion: RefDeletion) {
  if (deletion.kind === "tag") return undefined;
  const names = new Set(deletion.branches.map(({ local }) => local?.name));
  const held = refs.branches.find(
    ({ name, worktreePath }) => worktreePath !== undefined && names.has(name),
  );
  return refs.worktrees.find(
    ({ main, path }) => !main && path === held?.worktreePath,
  );
}

function deletedTitle(names: readonly string[]) {
  return `Deleted ${names.length === 1 ? names[0] : `${names.length} branches`}`;
}

function someMissing(branches: readonly DeletedBranch[]): StillApplies {
  return ({ refs }) => {
    const names = new Set(refs.branches.map(({ name }) => name));
    return branches.some(({ name }) => !names.has(name));
  };
}

export function isBeingDeleted(
  deletion: RefDeletion,
  target: RepositoryRefTarget,
) {
  if (deletion.kind === "tag")
    return (
      target._tag === "Tag" &&
      deletion.tags.some(({ name }) => name === target.name)
    );
  return deletion.branches.some(({ local, remote }) =>
    target._tag === "LocalBranch"
      ? local?.name === target.name
      : target._tag === "RemoteBranch" &&
        remote?.name === target.name &&
        remote.remote === target.remote,
  );
}

interface DeletionRow {
  readonly name: string;
  readonly local: boolean;
  readonly remote: string | undefined;
  readonly unmerged?: UnmergedBranch | undefined;
}

export function deletionSummary(
  deletion: RefDeletion,
  unmerged: readonly UnmergedBranch[] = [],
): {
  readonly title: string;
  readonly target: string | undefined;
  readonly rows: readonly DeletionRow[];
} {
  const rows: readonly DeletionRow[] =
    deletion.kind === "tag"
      ? deletion.tags.map(({ name }) => ({
          name,
          local: deletion.local,
          remote: deletion.remote,
        }))
      : deletion.branches.map((branch) => ({
          name: branchLabel(branch),
          local: branch.local !== undefined,
          remote: branch.remote?.remote,
          unmerged: unmerged.find((lost) =>
            sameBranch(lost.branch, branchDeletionInput(branch)),
          ),
        }));
  const [only] = rows;
  if (rows.length !== 1 || only === undefined)
    return {
      title: `Delete ${rows.length.toLocaleString()} ${refKinds[deletion.kind].plural}?`,
      target: undefined,
      rows,
    };
  const { name, local, remote } = only;
  const place =
    remote === undefined ? "" : `${local ? " here and" : ""} on ${remote}`;
  return { title: `Delete ${name}${place}?`, target: name, rows };
}

function branchLabel({
  local,
  remote,
}: Pick<BranchDeletion, "local" | "remote">) {
  return local?.name ?? remote?.name ?? "";
}

export function upstreamBranches(refs: RepositoryRefs) {
  const byName = new Map(
    refs.remoteBranches.map((branch) => [
      `${branch.remote}/${branch.name}`,
      branch,
    ]),
  );
  return (upstreamName: string | undefined): RemoteBranch | undefined =>
    upstreamName === undefined ? undefined : byName.get(upstreamName);
}

export function confirmsFirst(deletion: RefDeletion) {
  return (
    deletion.kind === "tag" ||
    deletion.branches.some((branch) => branch.remote !== undefined)
  );
}

function branchDeletionInput({ local, remote }: BranchTarget): BranchDeletion {
  return {
    ...(local === undefined
      ? {}
      : { local: { name: local.name, target: local.target } }),
    ...(remote === undefined
      ? {}
      : {
          remote: {
            name: remote.name,
            remote: remote.remote,
            target: remote.target,
          },
        }),
  };
}

function sameBranch(left: BranchDeletion, right: BranchDeletion) {
  return (
    left.local?.name === right.local?.name &&
    left.remote?.remote === right.remote?.remote &&
    left.remote?.name === right.remote?.name
  );
}

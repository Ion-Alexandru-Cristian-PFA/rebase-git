import { skipToken } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  type BranchDeletion,
  type BranchUpstreamTarget,
  RepositoryBranchesApi,
  type UnmergedBranch,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import type {
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type DeletedTag,
  RepositoryTagsApi,
} from "#contracts/repository-refs/repository-tags.contract.ts";
import {
  type LastingUndo,
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  type RefKind,
  refFailureMessages,
  refKinds,
} from "#web/features/refs/ref-kinds.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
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
      readonly ask?: boolean;
    }
  | {
      readonly kind: "tag";
      readonly tags: readonly DeletedTag[];
      readonly local: boolean;
      readonly remote?: string;
      readonly otherRemotes?: readonly string[];
    };

interface PendingDeletion {
  readonly deletion: RefDeletion;
  readonly busy: boolean;
  readonly unmerged?: readonly UnmergedBranch[];
  readonly earlier?: DeletedBranches;
}

interface DeletedBranches {
  readonly names: readonly string[];
  readonly restorable: readonly DeletedBranch[] | undefined;
}

interface DeletedBranch {
  readonly name: string;
  readonly target: string;
  readonly track?: BranchUpstreamTarget;
}

export function useRefDeletion({
  refs,
  focusTree,
  reveal,
}: {
  readonly refs: RepositoryRefs | undefined;
  readonly focusTree: () => void;
  readonly reveal: (kind: RefKind, name: string) => void;
}) {
  const createBranch = useCommand(RepositoryBranchesApi.create);
  const deletes = {
    branch: useCommand(RepositoryBranchesApi.delete),
    tag: useCommand(RepositoryTagsApi.delete),
  };
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const scope = useRepositoryScope();
  const [pending, setPendingState] = useState<PendingDeletion>();
  const asked =
    pending?.deletion.kind === "branch" && pending.unmerged === undefined
      ? pending.deletion
      : undefined;
  const preview = useEnvironmentQuery(
    RepositoryBranchesApi.unmerged,
    asked === undefined || scope === undefined
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          branches: asked.branches.map(branchDeletionInput),
        },
    { changes: "refs", enabled: pending?.busy !== true },
  );
  const unmerged =
    pending?.unmerged ?? (asked === undefined ? undefined : preview.data);
  const latestPending = useRef(pending);
  const setPending = (next: PendingDeletion | undefined) => {
    latestPending.current = next;
    setPendingState(next);
  };

  const cancel = () => {
    setPending(undefined);
    focusTree();
  };

  const remove = async (
    deletion: RefDeletion,
    force: boolean,
    earlier: DeletedBranches = { names: [], restorable: [] },
  ) => {
    const next =
      deletion.kind === "tag"
        ? await removeTags(deletion)
        : await removeBranches(deletion, force, earlier);
    if (next !== undefined) {
      setPending(next);
      return;
    }
    const current = latestPending.current;
    if (current !== undefined && current.deletion !== deletion) return;
    setPending(undefined);
    focusTree();
  };

  const removeTags = async ({
    kind: _,
    otherRemotes: _others,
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
    force: boolean,
    earlier: DeletedBranches,
  ): Promise<PendingDeletion | undefined> => {
    const result = await deletes.branch.run({
      branches: deletion.branches.map(branchDeletionInput),
      force,
    });
    const [first] = deletion.branches;
    const messages = refFailureMessages(
      first === undefined ? "" : branchLabel(first),
    );
    if (result._tag !== "Ok") {
      errorToast.failure("deleteBranch", result, messages);
      return undefined;
    }
    const { deleted, unmerged, failure } = result.value;
    const among = (list: readonly BranchDeletion[]) =>
      deletion.branches.filter((branch) =>
        list.some((other) => sameBranch(branchDeletionInput(branch), other)),
      );
    const removed = among(deleted);
    const now = deletedBranches(removed, refs);
    const done: DeletedBranches = {
      names: [...earlier.names, ...removed.map(branchLabel)],
      restorable:
        now === undefined || earlier.restorable === undefined
          ? undefined
          : [...earlier.restorable, ...now],
    };
    const restorable = done.restorable ?? [];
    const undoable =
      restorable.length === 0 ? undefined : undoDeletion(restorable);
    const [only] = done.names;
    if (failure !== undefined)
      errorToast.failure(
        "deleteBranch",
        { _tag: "Rejected", failure },
        messages,
        undoable,
      );
    else if (removed.length > 0) {
      const title =
        done.names.length === 1 && only !== undefined
          ? `Deleted ${only}`
          : `Deleted ${done.names.length} branches`;
      if (undoable === undefined) statusToast.success("deleteBranch", title);
      else statusToast.undoable("deleteBranch", title, undoable);
    }
    const kept = among(unmerged.map(({ branch }) => branch));
    return kept.length === 0
      ? undefined
      : {
          deletion: { kind: "branch", branches: kept },
          busy: false,
          unmerged,
          earlier: done,
        };
  };

  const undoDeletion = (deleted: readonly DeletedBranch[]): LastingUndo => ({
    run: () => void undo(deleted),
    inAnyWorktree: true,
    applies: ({ refs }) => {
      const names = new Set(refs.branches.map(({ name }) => name));
      return deleted.some(({ name }) => !names.has(name));
    },
  });

  const undo = async (deleted: readonly DeletedBranch[]) => {
    if (!createBranch.canRun) return;
    const restored = await Promise.all(
      deleted.map((branch) =>
        createBranch.run({
          name: branch.name,
          startPoint: branch.target,
          ...(branch.track === undefined ? {} : { track: branch.track }),
        }),
      ),
    );
    const failed = restored.findIndex((result) => result._tag !== "Ok");
    const failure = restored[failed];
    const [first] = deleted;
    if (failure !== undefined && failure._tag !== "Ok")
      errorToast.failure(
        "restoreBranch",
        failure,
        refFailureMessages(deleted[failed]?.name ?? ""),
        undoDeletion(
          deleted.filter((_, index) => restored[index]?._tag !== "Ok"),
        ),
      );
    else if (first !== undefined) reveal("branch", first.name);
  };

  return {
    pending: pending === undefined ? undefined : { ...pending, unmerged },
    cancel,
    request: (deletion: RefDeletion) => {
      if (confirmsFirst(deletion)) setPending({ deletion, busy: false });
      else if (deletes[deletion.kind].canRun) void remove(deletion, false);
    },
    confirm: () => {
      if (pending === undefined || pending.busy) return;
      if (!deletes[pending.deletion.kind].canRun) {
        cancel();
        return;
      }
      setPending({ ...pending, busy: true });
      void remove(
        pending.deletion,
        unmerged !== undefined && unmerged.length > 0,
        pending.earlier,
      );
    },
  };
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
): { readonly title: string; readonly rows: readonly DeletionRow[] } {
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
      rows,
    };
  const { name, local, remote } = only;
  const place =
    remote === undefined ? "" : `${local ? " here and" : ""} on ${remote}`;
  return { title: `Delete ${name}${place}?`, rows };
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
    deletion.ask === true ||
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

function deletedBranches(
  branches: readonly BranchTarget[],
  refs: RepositoryRefs | undefined,
): readonly DeletedBranch[] | undefined {
  const restorable = branches.flatMap(({ local, remote }) =>
    local === undefined || remote !== undefined ? [] : [local],
  );
  if (restorable.length !== branches.length) return undefined;
  const upstream = refs === undefined ? undefined : upstreamBranches(refs);
  return restorable.map((local) => {
    const track = upstream?.(local.upstream?.name);
    return {
      name: local.name,
      target: local.target,
      ...(track === undefined
        ? {}
        : { track: { name: track.name, remote: track.remote } }),
    };
  });
}

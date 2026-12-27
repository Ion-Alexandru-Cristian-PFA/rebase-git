import { useState } from "react";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import type {
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryTagsApi } from "#contracts/repository-refs/repository-tags.contract.ts";
import {
  type ErrorAction,
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useRefDeletion } from "#web/features/refs/ref-deletion.ts";
import {
  namingFailure,
  type RefKind,
  type RefRoute,
  refFailureMessages,
  type StartPoint,
} from "#web/features/refs/ref-kinds.ts";
import { upstreamLabel } from "#web/features/refs/repository-refs.ts";
import type { WorktreeRemoval } from "#web/features/worktrees/worktree-removal.tsx";
import { useNewWorktree } from "#web/features/worktrees/worktrees.ts";
import {
  type CommandFailure,
  useCommand,
} from "#web/platform/query/use-command.ts";

export interface NewBranch {
  readonly name: string;
  readonly from: StartPoint;
  readonly inWorktree: boolean;
  readonly follow: boolean;
}

type RefEdit =
  | {
      readonly kind: "create";
      readonly ref: RefKind;
      readonly startPoint: StartPoint;
    }
  | {
      readonly kind: "rename" | "upstream";
      readonly branch: LocalBranch;
      readonly rowId: string;
    };

export type RefEditing = ReturnType<typeof useRefEditing>;

export function useRefEditing({
  refs,
  focusTree,
  reveal,
  onCreated,
  onRenamed,
  removeWorktree,
}: {
  readonly refs: RepositoryRefs | undefined;
  readonly focusTree: () => void;
  readonly removeWorktree: WorktreeRemoval["remove"];
  readonly reveal: (
    kind: RefKind,
    name: string,
    replacedRowId?: string,
  ) => void;
  readonly onCreated: (branch: string) => void;
  readonly onRenamed: (rename: {
    readonly name: string;
    readonly newName: string;
  }) => void;
}) {
  const creates = {
    branch: useCommand(RepositoryBranchesApi.create),
    tag: useCommand(RepositoryTagsApi.create),
  };
  const newWorktree = useNewWorktree();
  const renameBranch = useCommand(RepositoryBranchesApi.rename);
  const changeUpstream = useCommand(RepositoryBranchesApi.setUpstream);
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const [edit, setEdit] = useState<RefEdit>();

  const cancel = () => {
    setEdit(undefined);
    focusTree();
  };

  const begin = (next: RefEdit) => setEdit(next);

  const refused = (
    action: ErrorAction,
    name: string,
    failure: CommandFailure<RefRoute>,
  ) => {
    const naming = namingFailure(name, failure);
    if (naming === undefined)
      errorToast.failure(action, failure, refFailureMessages(name));
    return naming;
  };

  const finish = (kind: RefKind, name: string, replacedRowId?: string) => {
    setEdit(undefined);
    reveal(kind, name, replacedRowId);
  };

  const createBranch = async ({
    name,
    from,
    inWorktree,
    follow,
  }: NewBranch) => {
    const start = { name, startPoint: from.oid, track: from.track };
    if (inWorktree) {
      cancel();
      void newWorktree.open({ _tag: "NewBranch", ...start }, follow);
      return undefined;
    }
    const created = await creates.branch.run({ ...start, inWorktree });
    if (created._tag !== "Ok") return refused("createBranch", name, created);
    finish("branch", name);
    if (follow) onCreated(name);
    return undefined;
  };

  const createTag = async (name: string, message: string | undefined) => {
    if (edit?.kind !== "create") return undefined;
    if (!creates.tag.canRun) {
      cancel();
      return undefined;
    }
    const created = await creates.tag.run({
      name,
      target: edit.startPoint.oid,
      ...(message === undefined ? {} : { message }),
    });
    if (created._tag !== "Ok") return refused("createTag", name, created);
    finish("tag", name);
    return undefined;
  };

  const rename = async (newName: string) => {
    if (!renameBranch.canRun || edit?.kind !== "rename") return undefined;
    const { name, target } = edit.branch;
    if (newName !== name) {
      const renamed = await renameBranch.run({
        ...(target === undefined ? {} : { expectedTarget: target }),
        name,
        newName,
      });
      if (renamed._tag !== "Ok")
        return refused("renameBranch", newName, renamed);
      onRenamed({ name, newName });
      const { upstream } = renamed.value.branch;
      if (upstream?.gone === false && upstream.name.endsWith(`/${name}`))
        statusToast.success(
          "renameBranch",
          `${newName} still follows ${upstream.name}`,
          () => void setUpstream(newName, undefined),
          "Remove upstream",
        );
    }
    finish("branch", newName, edit.rowId);
    return undefined;
  };

  const setUpstream = async (
    branch: string,
    remoteBranch: RemoteBranch | undefined,
  ) => {
    const changed = await changeUpstream.run({
      name: branch,
      upstream:
        remoteBranch === undefined
          ? null
          : { name: remoteBranch.name, remote: remoteBranch.remote },
    });
    errorToast.failure("setUpstream", changed, refFailureMessages(branch));
    return changed._tag === "Ok";
  };

  const chooseUpstream = async (chosen: string) => {
    if (edit?.kind !== "upstream") return undefined;
    const { name, upstream } = edit.branch;
    const remoteBranch = refs?.remoteBranches.find(
      (branch) => `${branch.remote}/${branch.name}` === chosen,
    );
    if (
      chosen === upstreamLabel(upstream) ||
      (changeUpstream.canRun && (await setUpstream(name, remoteBranch)))
    )
      cancel();
    return undefined;
  };

  return {
    edit,
    writable: creates.branch.canRun,
    cancel,
    createBranch,
    createTag,
    rename,
    chooseUpstream,
    draft: (kind: RefKind, startPoint: StartPoint) =>
      begin({ kind: "create", ref: kind, startPoint }),
    startRename: (branch: LocalBranch, rowId: string) =>
      begin({ kind: "rename", branch, rowId }),
    startUpstream: (branch: LocalBranch, rowId: string) =>
      begin({ kind: "upstream", branch, rowId }),
    deletion: useRefDeletion({ refs, focusTree, reveal, removeWorktree }),
  };
}

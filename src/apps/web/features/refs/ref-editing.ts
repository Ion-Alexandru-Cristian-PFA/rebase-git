import { useState } from "react";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import type {
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryTagsApi } from "#contracts/repository-refs/repository-tags.contract.ts";
import { useBranchOrigin } from "#web/features/branch-families/branch-origin.ts";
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
import {
  type CommandFailure,
  useCommand,
} from "#web/platform/query/use-command.ts";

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
}: {
  readonly refs: RepositoryRefs | undefined;
  readonly focusTree: () => void;
  readonly reveal: (
    kind: RefKind,
    name: string,
    from?: { readonly rowId?: string; readonly branch?: string },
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
  const renameBranch = useCommand(RepositoryBranchesApi.rename);
  const changeUpstream = useCommand(RepositoryBranchesApi.setUpstream);
  const origin = useBranchOrigin();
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

  const finish = (...revealed: Parameters<typeof reveal>) => {
    setEdit(undefined);
    reveal(...revealed);
  };

  const create = async (
    name: string,
    {
      message,
      checkout,
    }: { readonly message?: string; readonly checkout: boolean },
  ) => {
    if (edit?.kind !== "create") return undefined;
    const { ref, startPoint } = edit;
    if (!creates[ref].canRun) {
      cancel();
      return undefined;
    }
    const created =
      ref === "branch"
        ? await creates.branch.run({
            name,
            startPoint: startPoint.oid,
            ...(startPoint.track === undefined
              ? {}
              : { track: startPoint.track }),
          })
        : await creates.tag.run({
            name,
            target: startPoint.oid,
            ...(message === undefined ? {} : { message }),
          });
    if (created._tag !== "Ok")
      return refused(
        ref === "branch" ? "createBranch" : "createTag",
        name,
        created,
      );
    if (ref === "branch") origin.record(name, startPoint);
    finish(ref, name, startPoint);
    if (ref === "branch" && checkout) onCreated(name);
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
        ...(origin.followed ? { keepChildren: true } : {}),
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
    finish("branch", newName, { rowId: edit.rowId });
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
    create,
    rename,
    chooseUpstream,
    draft: (kind: RefKind, startPoint: StartPoint) =>
      begin({ kind: "create", ref: kind, startPoint }),
    startRename: (branch: LocalBranch, rowId: string) =>
      begin({ kind: "rename", branch, rowId }),
    startUpstream: (branch: LocalBranch, rowId: string) =>
      begin({ kind: "upstream", branch, rowId }),
    deletion: useRefDeletion({ focusTree, reveal }),
  };
}

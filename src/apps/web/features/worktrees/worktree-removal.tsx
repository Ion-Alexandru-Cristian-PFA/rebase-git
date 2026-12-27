import { Fragment, useState } from "react";
import type {
  RepositoryRefs,
  RepositoryWorktree,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  RepositoryWorktreesApi,
  type WorktreeChanged,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  ConfirmNotice,
  LostFiles,
} from "#web/features/notifications/persistent-notification.tsx";
import { mainWorktreePath } from "#web/features/refs/repository-refs.ts";
import { useSwitchWorktree } from "#web/features/workspace-panel/api.ts";
import { worktreeName } from "#web/features/worktrees/worktree-names.ts";
import { worktreeFailureMessages } from "#web/features/worktrees/worktrees.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { rejection } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

interface Removal {
  readonly worktree: RepositoryWorktree;
  readonly deleteBranch?: (() => void) | undefined;
}

export type WorktreeRemoval = ReturnType<typeof useWorktreeRemoval>;

export function useWorktreeRemoval(
  refs: RepositoryRefs | undefined,
  onDone: () => void,
) {
  const scope = useRepositoryScope();
  const main = refs && mainWorktreePath(refs);
  const target =
    scope === undefined || main === undefined
      ? undefined
      : { repositoryId: scope.repositoryId, worktreePath: main };
  const remove = useCommand(RepositoryWorktreesApi.remove, { target });
  const unlock = useCommand(RepositoryWorktreesApi.unlock, { target });
  const switchWorktree = useSwitchWorktree();
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const [asking, setAsking] = useState<
    Removal & { readonly review: WorktreeChanged }
  >();
  const settle = () => {
    setAsking(undefined);
    onDone();
  };
  const run = async (removal: Removal, confirmation?: string) => {
    const { worktree, deleteBranch } = removal;
    const result = await remove.run({ target: worktree.path, confirmation });
    const review = result._tag === "Ok" ? undefined : rejection(result);
    if (review?._tag === "WorktreeChanged") {
      if (review.uncommitted.count + review.ignored.count === 0) {
        await run(removal, review.fingerprint);
        return;
      }
      statusToast.close("removeWorktree");
      setAsking({ ...removal, review });
      return;
    }
    settle();
    if (result._tag !== "Ok") {
      errorToast.failure("removeWorktree", result, worktreeFailureMessages);
      return;
    }
    if (worktree.path === scope?.worktreePath && main !== undefined)
      switchWorktree(main);
    if (deleteBranch === undefined)
      statusToast.success(
        "removeWorktree",
        `Worktree removed for ${ownerOf(worktree)}`,
      );
    else {
      statusToast.close("removeWorktree");
      deleteBranch();
    }
  };
  return {
    asking,
    removing: remove.running,
    cancel: settle,
    confirm: () => {
      if (asking !== undefined) void run(asking, asking.review.fingerprint);
    },
    remove: (worktree: RepositoryWorktree, deleteBranch?: () => void) => {
      if (remove.running) return;
      statusToast.progress(
        "removeWorktree",
        `Removing worktree for ${ownerOf(worktree)}…`,
      );
      void run(
        { worktree, deleteBranch },
        worktree.missing ? "prune" : undefined,
      );
    },
    unlock: async ({ path }: RepositoryWorktree) =>
      errorToast.failure("unlockWorktree", await unlock.run({ target: path })),
  };
}

export function WorktreeRemovalConfirmation({
  removal: { asking, cancel, confirm, removing },
}: {
  readonly removal: WorktreeRemoval;
}) {
  if (asking === undefined) return null;
  const { deleteBranch, review, worktree } = asking;
  const [first, ...others] = [
    { kind: "uncommitted", ...review.uncommitted },
    { kind: "ignored", ...review.ignored },
  ].filter(({ count }) => count > 0);
  const owner = ownerOf(worktree);
  const question =
    deleteBranch === undefined
      ? `Remove worktree for ${owner}?`
      : `Delete ${owner} and its worktree?`;
  return (
    <ConfirmNotice
      key={review.fingerprint}
      action={deleteBranch === undefined ? "Remove" : "Delete"}
      busy={removing ? "Removing" : undefined}
      onCancel={cancel}
      onConfirm={confirm}
      summary={first && filesOf(first)}
      title={
        review.uncommitted.count === 0
          ? question
          : `${question} Uncommitted changes will be lost.`
      }
    >
      {first === undefined ? null : (
        <>
          <LostFiles paths={first.paths} count={first.count} />
          {others.map((lost) => (
            <Fragment key={lost.kind}>
              <p className="mt-2 font-medium text-foreground">
                {filesOf(lost)}
              </p>
              <LostFiles paths={lost.paths} count={lost.count} />
            </Fragment>
          ))}
        </>
      )}
    </ConfirmNotice>
  );
}

function ownerOf({ head, path }: RepositoryWorktree) {
  return head.branch ?? worktreeName(path);
}

function filesOf({
  kind,
  paths,
  count,
}: {
  readonly kind: string;
  readonly paths: readonly string[];
  readonly count: number;
}) {
  const folders = paths.filter((path) => path.endsWith("/")).length;
  const items =
    folders === 0
      ? `file${count === 1 ? "" : "s"}`
      : folders === paths.length
        ? `folder${count === 1 ? "" : "s"}`
        : "files and folders";
  return `${count.toLocaleString()} ${kind} ${items}`;
}

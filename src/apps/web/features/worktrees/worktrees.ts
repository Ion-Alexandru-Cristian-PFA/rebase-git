import { skipToken } from "@tanstack/react-query";
import type { RouteFailure } from "#contracts/environment-connection/environment-route.contract.ts";
import type {
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  RepositoryWorktreesApi,
  type WorktreeRejected,
  type WorktreeStart,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { refFailureMessages } from "#web/features/refs/ref-kinds.ts";
import {
  defaultBranchName,
  mainWorktreePath,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { useSwitchWorktree } from "#web/features/workspace-panel/api.ts";
import { worktreeName } from "#web/features/worktrees/worktree-names.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import type { FailureMessages } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

const countsFreshness = 30_000;

type WorktreeFailure =
  | RouteFailure<typeof RepositoryWorktreesApi.create>
  | RouteFailure<typeof RepositoryWorktreesApi.remove>;

export function useWorktreeStatus(enabled: boolean) {
  const scope = useRepositoryScope();
  return useEnvironmentQuery(
    RepositoryWorktreesApi.status,
    scope === undefined
      ? skipToken
      : { repositoryId: scope.repositoryId, worktreePath: scope.worktreePath },
    {
      changes: "index",
      enabled,
      cancelWhenDisabled: false,
      staleTime: countsFreshness,
      persist: "query",
      gcTime: Number.POSITIVE_INFINITY,
    },
  );
}

export function newWorktreeStart(
  refs: RepositoryRefs,
  target: RepositoryRefTarget,
): WorktreeStart | undefined {
  if (target._tag === "Tag" || target.name === defaultBranchName(refs))
    return undefined;
  const { name } = target;
  const local = refs.branches.find((branch) => branch.name === name);
  if (target._tag === "RemoteBranch") {
    const { remote } = target;
    const source = refs.remoteBranches.find(
      (branch) => branch.name === name && branch.remote === remote,
    );
    if (local === undefined)
      return source?.target === undefined
        ? undefined
        : {
            _tag: "NewBranch",
            name,
            startPoint: source.target,
            track: { name, remote },
          };
    if ((local.upstream?.name ?? `${remote}/${name}`) !== `${remote}/${name}`)
      return undefined;
  }
  const { worktreePath } = local ?? {};
  return local === undefined ||
    (worktreePath !== undefined && worktreePath !== mainWorktreePath(refs))
    ? undefined
    : { _tag: "Branch", name };
}

export function useNewWorktree() {
  const { refs } = useScopedRepositoryRefs();
  const create = useCommand(RepositoryWorktreesApi.create);
  const switchWorktree = useSwitchWorktree();
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const main = refs && mainWorktreePath(refs);
  const repository = main === undefined ? "The repository" : worktreeName(main);
  const open = async (start: WorktreeStart, follow = true) => {
    const { name } = start;
    if (create.running && create.latest?.input?.start.name === name) return;
    statusToast.progress("createWorktree", `Creating worktree for ${name}…`);
    const result = await create.run({ start });
    if (result._tag !== "Ok") {
      errorToast.failure("createWorktree", result, {
        ...refFailureMessages(name),
        ...worktreeFailureMessages,
        WorktreeRejected: ({ reason }) =>
          reason === "NoDefaultBranch"
            ? `${repository} has no default branch to switch to.`
            : rejectionMessage(reason),
        BranchCheckedOutElsewhere: ({ name }) =>
          `Cannot switch ${repository} to ${name}. It is already checked out in another worktree.`,
        CheckoutRejected: () => "Uncommitted changes would be overwritten.",
        CheckoutStashKept: () =>
          "Uncommitted changes could not be applied and were kept in a stash.",
      });
      return;
    }
    const { mainBranch, skippedFiles, stash, worktreePath } = result.value;
    const show = () => switchWorktree(worktreePath);
    if (follow) show();
    const offered = follow ? undefined : show;
    if (stash !== undefined)
      statusToast.warning(
        "createWorktree",
        "Worktree created. Uncommitted changes could not be applied and were kept in a stash.",
      );
    else if (skippedFiles !== undefined)
      statusToast.warning(
        "createWorktree",
        `Worktree created. ${skippedFiles === 1 ? "1 ignored file" : `${skippedFiles.toLocaleString()} ignored files`} could not be copied.`,
      );
    else if (mainBranch !== undefined)
      statusToast.success(
        "createWorktree",
        `Worktree created. ${repository} is now on ${mainBranch}.`,
        offered,
        "Switch",
      );
    else if (follow) statusToast.close("createWorktree");
    else
      statusToast.success(
        "createWorktree",
        `Worktree created for ${name}`,
        offered,
        "Switch",
      );
  };
  return { open, canRun: create.canRun };
}

export const worktreeFailureMessages: FailureMessages<WorktreeFailure> = {
  WorktreeRejected: ({ reason }) => rejectionMessage(reason),
  WorktreeChanged: () => "The worktree has new uncommitted changes.",
};

function rejectionMessage(reason: WorktreeRejected["reason"]) {
  switch (reason) {
    case "FolderExists":
      return "That folder already exists.";
    case "NotAbsolute":
      return "Enter a full folder path.";
    case "Locked":
      return "The worktree is locked.";
    case "Main":
      return "The main worktree can't be removed.";
    case "Current":
      return "This worktree is open.";
    case "Unsaved":
      return "Its commits aren't on any branch.";
    case "NoDefaultBranch":
      return "The repository has no default branch to switch to.";
  }
}

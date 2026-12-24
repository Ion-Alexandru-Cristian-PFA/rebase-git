import { type Query, type QueryClient, skipToken } from "@tanstack/react-query";
import { useRef } from "react";
import {
  type BranchUpstream,
  type KeptCheckoutStash,
  type RepositoryCheckedOut,
  type RepositoryRefs,
  RepositoryRefsApi,
  type RepositoryRefTarget,
  type RevisionTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import type { StartPoint } from "#web/features/refs/ref-kinds.ts";
import { useOpenChanges } from "#web/features/working-changes/show-change.ts";
import {
  useShowPanel,
  useSwitchWorktree,
} from "#web/features/workspace-panel/api.ts";
import {
  isRouteQuery,
  type QueryFailure,
  useEnvironmentQuery,
} from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  rejection,
} from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

export interface RepositoryRefsRead {
  readonly refs: RepositoryRefs | undefined;
  readonly restored: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly folderMissing: boolean | undefined;
  readonly retry: () => void;
  readonly read: () => Promise<RepositoryRefs | undefined>;
}

export type RepositoryRefActivation =
  | { readonly _tag: "AlreadyCurrent" }
  | { readonly _tag: "Checkout"; readonly target: RevisionTarget }
  | { readonly _tag: "SwitchWorktree"; readonly worktreePath: string };

export interface RefActivation {
  readonly select: (target: RevisionTarget) => void;
  readonly offline: (target: RevisionTarget) => boolean;
  readonly checkingOut: RevisionTarget | undefined;
}

export function useRepositoryRefs(
  repositoryId: string | undefined,
  {
    refetchOnWindowFocus = false,
  }: { readonly refetchOnWindowFocus?: false | "always" } = {},
): RepositoryRefsRead {
  const query = useEnvironmentQuery(
    RepositoryRefsApi.read,
    repositoryId === undefined ? skipToken : { repositoryId },
    {
      changes: "refs",
      persist: "snapshot",
      gcTime: Number.POSITIVE_INFINITY,
      ...(refetchOnWindowFocus && { refetchOnWindowFocus }),
    },
  );
  const { refetch } = query;
  const retry = () => void refetch();
  return {
    refs: query.data,
    restored: query.data !== undefined && query.dataUpdatedAt === 0,
    loading:
      query.data === undefined && !query.isError && repositoryId !== undefined,
    error: query.isError ? describeFailure(query.error) : null,
    folderMissing: query.isError
      ? isFolderMissing(query.error)
      : query.isSuccess
        ? false
        : undefined,
    retry,
    read: async () => {
      const { data, isSuccess } = await refetch();
      return isSuccess ? data : undefined;
    },
  };
}

function isFolderMissing(failure: QueryFailure<typeof RepositoryRefsApi.read>) {
  const rejected = rejection(failure);
  return (
    rejected?._tag === "RepositoryRejected" &&
    rejected.reason === "FolderMissing"
  );
}

export function useScopedRepositoryRefs() {
  const scope = useRepositoryScope();
  return useRepositoryRefs(scope?.repositoryId);
}

export function useActiveHead() {
  const scope = useRepositoryScope();
  const { refs } = useRepositoryRefs(scope?.repositoryId);
  return refs === undefined || scope === undefined
    ? undefined
    : activeHead(refs, scope.worktreePath);
}

export function forgetRepositoryRefs(
  queryClient: QueryClient,
  environmentId: string,
  logicalRepositoryId: string,
) {
  forget(
    queryClient,
    (query) =>
      isRouteQuery(query, RepositoryRefsApi.read, environmentId) &&
      (query.meta?.repositoryId === logicalRepositoryId ||
        (query.state.data as RepositoryRefs | undefined)
          ?.logicalRepositoryId === logicalRepositoryId),
  );
}

export function forgetAllRepositoryRefs(queryClient: QueryClient) {
  forget(queryClient, (query) => isRouteQuery(query, RepositoryRefsApi.read));
}

function forget(
  queryClient: QueryClient,
  predicate: (query: Query) => boolean,
) {
  queryClient.removeQueries({ predicate, type: "inactive" });
  void queryClient.resetQueries({ predicate });
}

function checkoutStashMessage(stash: KeptCheckoutStash, target: string) {
  const saved = `in Stashes → “Before checking out ${target}” (${stash.oid.slice(0, 8)}).`;
  switch (stash.outcome) {
    case "Backup":
      return `Local changes restored. Backup ${saved}`;
    case "IndexConflict":
      return `Staged changes conflict. Your changes are ${saved}`;
    case "Conflicts":
      return `${stash.conflicts === 1 ? "1 file has" : `${stash.conflicts} files have`} conflicts. A copy is ${saved}`;
    case "NotRestored":
      return `Couldn't fully restore local changes. Your changes are ${saved}`;
    case "SaveFailed":
      return `Stashing failed. Check the copy ${saved}`;
  }
}

export function useRefActivation({
  refs,
  restored,
}: RepositoryRefsRead): RefActivation {
  const scope = useRepositoryScope();
  const switchWorktree = useSwitchWorktree();
  const statusToast = useStatusToast();
  const checkout = useCommand(RepositoryRefsApi.checkout, {
    progress: ({ percent, largeFiles }) => {
      if (largeFiles)
        statusToast.progress("checkout", "Pulling large files", {
          percent,
          cancel: () => checkout.cancel(),
        });
    },
  });
  const errorToast = useErrorToast();
  const openChanges = useOpenChanges();
  const showPanel = useShowPanel();
  const reviewKept = ({ oid, outcome }: KeptCheckoutStash) =>
    outcome === "Backup"
      ? undefined
      : outcome === "Conflicts"
        ? openChanges()
        : {
            label: "Show stash",
            onlyHere: true,
            run: () =>
              showPanel({
                type: "open",
                kind: "stash",
                input: { _tag: "Stash", oid },
              }),
          };
  const { run } = checkout;
  const checkingOutIn = useRef<string>(undefined);
  const offerBranch = ({
    commits,
    oid,
  }: NonNullable<RepositoryCheckedOut["left"]>) =>
    statusToast.warning(
      "createBranch",
      commits === 1
        ? "You left 1 commit on no branch"
        : `You left ${commits.toLocaleString()} commits on no branch`,
      `The last one is ${oid.slice(0, 8)}.`,
      {
        label: "Create branch",
        run: () =>
          void refIntents.emit({ _tag: "DraftRef", kind: "branch", oid }),
        onlyHere: true,
      },
    );
  const offerPull = (name: string, upstream: string, behind: number) =>
    statusToast.warning(
      "pull",
      `${name} is ${behind === 1 ? "1 commit" : `${behind.toLocaleString()} commits`} behind ${upstream}`,
      undefined,
      refs?.branches.find((branch) => branch.name === name)?.upstream ===
        undefined
        ? undefined
        : {
            label: "Pull",
            run: () =>
              void refIntents.emit({
                _tag: "RunRefAction",
                target: { _tag: "LocalBranch", name },
                id: "pull",
              }),
            onlyHere: true,
          },
    );
  const offline = (target: RevisionTarget) =>
    !checkout.canRun &&
    scope !== undefined &&
    refs !== undefined &&
    resolveRefActivation(refs, scope.worktreePath, target)._tag === "Checkout";
  const select = (target: RevisionTarget) => {
    if (
      scope === undefined ||
      refs === undefined ||
      checkout.running ||
      checkingOutIn.current === scope.worktreePath ||
      offline(target)
    )
      return;
    const activation = resolveRefActivation(refs, scope.worktreePath, target);
    if (activation._tag === "SwitchWorktree")
      switchWorktree(activation.worktreePath);
    else if (activation._tag === "Checkout" && !restored) {
      const { worktreePath } = scope;
      const name = revisionName(target);
      checkingOutIn.current = worktreePath;
      void run({ target })
        .then((result) => {
          if (result._tag === "Ok") {
            const { behind, head, left, stash } = result.value;
            const detached = head.branch === undefined;
            if (typeof stash === "object")
              statusToast.warning(
                "checkout",
                detached ? `HEAD detached at ${name}` : `Checked out ${name}`,
                checkoutStashMessage(stash, name),
                reviewKept(stash),
              );
            else if (detached)
              statusToast.success("checkout", `HEAD detached at ${name}`);
            else statusToast.close("checkout");
            if (left !== undefined) offerBranch(left);
            else if (
              behind !== undefined &&
              target._tag === "RemoteBranch" &&
              typeof stash !== "object"
            )
              offerPull(target.name, refTargetName(target), behind);
            return;
          }
          const failure = rejection(result);
          if (failure?._tag === "CheckoutStashKept")
            errorToast.show(
              "checkout",
              checkoutStashMessage(failure.stash, name),
              reviewKept(failure.stash),
            );
          else if (
            failure?._tag === "CheckoutRejected" &&
            failure.reason === "Conflicts"
          )
            errorToast.show(
              "checkout",
              "Resolve the conflicts first.",
              openChanges(),
            );
          else
            errorToast.failure("checkout", result, {
              CheckoutRejected: ({ reason }) =>
                reason === "StashFailed"
                  ? "Local changes could not be stashed."
                  : "Local changes would be overwritten.",
            });
        })
        .finally(() => {
          if (checkingOutIn.current === worktreePath)
            checkingOutIn.current = undefined;
        });
    }
  };
  return {
    select,
    offline,
    checkingOut: checkout.running ? checkout.latest?.input?.target : undefined,
  };
}

export function revisionName(target: RevisionTarget) {
  return target._tag === "Commit" ? target.oid.slice(0, 8) : target.name;
}

export function refTargetName(target: RepositoryRefTarget) {
  return target._tag === "RemoteBranch"
    ? `${target.remote}/${target.name}`
    : target.name;
}

export function resolveRefActivation(
  refs: RepositoryRefs,
  activeWorktreePath: string,
  target: RevisionTarget,
): RepositoryRefActivation {
  if (target._tag === "Commit")
    return activeHead(refs, activeWorktreePath)?.commit === target.oid
      ? { _tag: "AlreadyCurrent" }
      : { _tag: "Checkout", target };
  if (target._tag === "RemoteBranch") {
    return refs.branches.some(
      (branch) =>
        branch.name === target.name &&
        (branch.upstream === undefined ||
          branch.upstream.name === `${target.remote}/${target.name}`),
    )
      ? resolveRefActivation(refs, activeWorktreePath, {
          _tag: "LocalBranch",
          name: target.name,
        })
      : { _tag: "Checkout", target };
  }
  if (target._tag === "Tag") return { _tag: "Checkout", target };

  const branch = refs.branches.find(
    (candidate) => candidate.name === target.name,
  );
  if (
    branch?.worktreePath !== undefined &&
    branch.worktreePath !== activeWorktreePath
  ) {
    return { _tag: "SwitchWorktree", worktreePath: branch.worktreePath };
  }
  return activeHead(refs, activeWorktreePath)?.branch === target.name
    ? { _tag: "AlreadyCurrent" }
    : { _tag: "Checkout", target };
}

export function activeHead(refs: RepositoryRefs, activeWorktreePath: string) {
  return refs.worktrees.find((worktree) => worktree.path === activeWorktreePath)
    ?.head;
}

export function headLabel({
  branch,
  commit,
}: RepositoryRefs["worktrees"][number]["head"]) {
  return branch ?? `Detached at ${commit.slice(0, 7)}`;
}

export function upstreamLabel(upstream: BranchUpstream | undefined) {
  return upstream?.name.replace(/^refs\/heads\//, "") ?? "";
}

export function headStartPoint(
  head: RepositoryRefs["worktrees"][number]["head"] | undefined,
): StartPoint | undefined {
  return head === undefined || isUnborn(head.commit)
    ? undefined
    : {
        label: head.branch ?? head.commit.slice(0, 7),
        name: "",
        oid: head.commit,
      };
}

export function isUnborn(commit: string | undefined) {
  return commit !== undefined && /^0+$/.test(commit);
}

export function resolveActiveWorktreePath(
  refs: RepositoryRefs,
  preferredPath: string,
): string {
  const present = refs.worktrees.filter((worktree) => !worktree.missing);
  if (present.some((worktree) => worktree.path === preferredPath)) {
    return preferredPath;
  }
  return (
    present.find((worktree) => worktree.main)?.path ??
    present[0]?.path ??
    preferredPath
  );
}

export type RefSourceTarget = RepositoryRefTarget | string;

export interface RefSource {
  readonly label: string;
  readonly ref: string | null;
  readonly commit: string;
}

export function refSource(
  refs: RepositoryRefs,
  target: RefSourceTarget,
): RefSource | undefined {
  if (typeof target === "string") {
    const branch = refs.branches.find((local) => local.target === target);
    if (branch !== undefined)
      return { label: branch.name, ref: branch.name, commit: target };
    const remote = refs.remoteBranches.find((ref) => ref.target === target);
    if (remote !== undefined)
      return remoteSource(remote.remote, remote.name, target);
    return { label: target.slice(0, 8), ref: null, commit: target };
  }
  switch (target._tag) {
    case "LocalBranch": {
      const commit = refs.branches.find(
        ({ name }) => name === target.name,
      )?.target;
      return commit === undefined
        ? undefined
        : { label: target.name, ref: target.name, commit };
    }
    case "RemoteBranch": {
      const commit = refs.remoteBranches.find(
        ({ name, remote }) => name === target.name && remote === target.remote,
      )?.target;
      return commit === undefined
        ? undefined
        : remoteSource(target.remote, target.name, commit);
    }
    case "Tag": {
      const commit = refs.tags.find(({ name }) => name === target.name)?.target;
      return commit === undefined
        ? undefined
        : { label: target.name, ref: target.name, commit };
    }
  }
}

function remoteSource(remote: string, name: string, commit: string) {
  const ref = `${remote}/${name}`;
  return { label: ref, ref, commit };
}

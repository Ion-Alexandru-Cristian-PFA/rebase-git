import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  type KeptCheckoutStash,
  type RepositoryCheckedOut,
  type RepositoryRefs,
  RepositoryRefsApi,
  type RevisionTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  onceTrue,
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import {
  activeHead,
  type RepositoryRefsRead,
  refTargetName,
  resolveRefActivation,
  revisionName,
} from "#web/features/refs/repository-refs.ts";
import { useStashCommands } from "#web/features/stashes/stashes.ts";
import { useOpenChanges } from "#web/features/working-changes/show-change.ts";
import {
  useShowPanel,
  useSwitchWorktree,
} from "#web/features/workspace-panel/api.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { rejection } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

export interface RefActivation {
  readonly select: (target: RevisionTarget) => void;
  readonly offline: (target: RevisionTarget) => boolean;
  readonly checkingOut: RevisionTarget | undefined;
}

function leftOut({ outcome }: KeptCheckoutStash) {
  return outcome === "IndexConflict";
}

function checkoutStashMessage(stash: KeptCheckoutStash) {
  const saved = "Saved in Stashes.";
  switch (stash.outcome) {
    case "Backup":
      return "Backup in Stashes.";
    case "IndexConflict":
      return `Staged changes conflict. ${saved}`;
    case "Conflicts":
      return `${stash.conflicts === 1 ? "1 file has" : `${stash.conflicts} files have`} conflicts. ${saved}`;
    case "NotRestored":
      return `Local changes not restored. ${saved}`;
    case "SaveFailed":
      return `Stashing failed. ${saved}`;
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
  const stashes = useStashCommands();
  const showStash = (oid: string) =>
    showPanel({
      type: "open",
      kind: "stash",
      input: { _tag: "Stash", oid },
    });
  const reviewKept = ({ oid, outcome }: KeptCheckoutStash) =>
    outcome === "Backup"
      ? undefined
      : outcome === "Conflicts"
        ? openChanges()
        : {
            label: "Show stash",
            onlyHere: true,
            run: () => showStash(oid),
          };
  const { run } = checkout;
  const checkingOutIn = useRef<string>(undefined);
  const bringBack = async (branch: string, oid: string) => {
    const returned = await run({
      target: { _tag: "LocalBranch", name: branch },
    });
    if (returned._tag !== "Ok") {
      errorToast.failure("checkout", returned);
      return;
    }
    const { stash } = returned.value;
    if (typeof stash === "object")
      statusToast.warning(
        "checkout",
        `Switched to ${branch}`,
        checkoutStashMessage(stash),
        reviewKept(stash),
      );
    else
      await stashes.restore(
        { oid, restoreIndex: true, drop: true, onlyOn: branch },
        `Your changes are back on ${branch}`,
        scope?.worktreePath,
      );
  };
  const reportLeftOut = (
    stash: KeptCheckoutStash,
    name: string,
    from: string | undefined,
  ) => {
    const show = { label: "Show stash", run: () => showStash(stash.oid) };
    statusToast.choose(
      "keptChanges",
      `Switched to ${name}. Uncommitted changes were not moved.`,
      from === undefined
        ? [show]
        : [
            {
              label: `Bring back on ${from}`,
              run: () => void bringBack(from, stash.oid),
            },
            show,
          ],
      onceTrue(
        ({ stashes }) =>
          stashes === undefined || stashes.some(({ oid }) => oid === stash.oid),
      ),
    );
  };
  const offerBranch = ({
    commits,
    oid,
  }: NonNullable<RepositoryCheckedOut["left"]>) =>
    statusToast.warning(
      "createBranch",
      commits === 1
        ? "You left 1 commit on no branch"
        : `You left ${commits.toLocaleString()} commits on no branch`,
      oid.slice(0, 8),
      {
        label: "Create branch",
        run: () =>
          void refIntents.emit({ _tag: "DraftRef", kind: "branch", oid }),
        onlyHere: true,
      },
    );
  const offerPull = (name: string, upstream: string, behind: number) => {
    const title = `${name} is ${behind === 1 ? "1 commit" : `${behind.toLocaleString()} commits`} behind ${upstream}`;
    const upstreamIn = ({ branches }: RepositoryRefs) =>
      branches.find((branch) => branch.name === name)?.upstream;
    if (refs === undefined || upstreamIn(refs)?.name !== upstream) {
      statusToast.warning("pull", title);
      return;
    }
    const pull = () =>
      void refIntents.emit({
        _tag: "RunRefAction",
        target: { _tag: "LocalBranch", name },
        id: "pull",
      });
    statusToast.choose("pull", title, [{ label: "Pull", run: pull }], (now) => {
      const tracked = upstreamIn(now.refs);
      return (
        tracked?.name === upstream &&
        (tracked.behind ?? behind) === behind &&
        scope !== undefined &&
        activeHead(now.refs, scope.worktreePath)?.branch === name
      );
    });
  };
  const offline = (target: RevisionTarget) =>
    !checkout.canRun &&
    scope !== undefined &&
    refs !== undefined &&
    resolveRefActivation(refs, scope.worktreePath, target)._tag === "Checkout";
  const [queued, setQueued] = useState<{
    readonly target: RevisionTarget;
    readonly worktreePath: string;
  }>();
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
      if (activation.worktreePath !== worktreePath) {
        setQueued({ target, worktreePath: activation.worktreePath });
        switchWorktree(activation.worktreePath);
        return;
      }
      const name = revisionName(target);
      const from = activeHead(refs, worktreePath)?.branch;
      checkingOutIn.current = worktreePath;
      void run({ target })
        .then((result) => {
          if (result._tag === "Ok") {
            const { behind, head, left, stash } = result.value;
            const detached = head.branch === undefined;
            if (typeof stash === "object" && leftOut(stash)) {
              statusToast.close("checkout");
              reportLeftOut(stash, name, from);
            } else if (typeof stash === "object")
              statusToast.warning(
                "checkout",
                detached ? `HEAD detached at ${name}` : `Switched to ${name}`,
                checkoutStashMessage(stash),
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
              checkoutStashMessage(failure.stash),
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
                  : "Uncommitted changes would be overwritten.",
            });
        })
        .finally(() => {
          if (checkingOutIn.current === worktreePath)
            checkingOutIn.current = undefined;
        });
    }
  };
  const checkOutQueued = useEffectEvent(() => {
    if (queued === undefined || queued.worktreePath !== scope?.worktreePath)
      return;
    setQueued(undefined);
    select(queued.target);
  });
  useEffect(() => {
    if (queued?.worktreePath === scope?.worktreePath) checkOutQueued();
  }, [queued, scope?.worktreePath]);
  return {
    select,
    offline,
    checkingOut: checkout.running ? checkout.latest?.input?.target : undefined,
  };
}

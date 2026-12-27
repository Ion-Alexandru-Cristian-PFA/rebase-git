import type { MergeMode } from "#contracts/repository-operations/repository-operations.contract.ts";
import type {
  BranchUpstream,
  LocalBranch,
  RepositoryRefs,
  RepositoryRefTarget,
  RepositoryWorktree,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { WorktreeStart } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import type { RebaseActionId } from "#web/features/rebase/rebase-actions.ts";
import {
  action,
  branchDeleteMenu,
  remoteDeleteMenu,
  tagDeleteMenu,
  tagRemotes,
} from "#web/features/refs/ref-delete-actions.ts";
import type { RefEditing } from "#web/features/refs/ref-editing.ts";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import type { RefKind } from "#web/features/refs/ref-kinds.ts";
import {
  activeHead,
  refStartPoint,
  refTargetName,
  resolveRefActivation,
} from "#web/features/refs/repository-refs.ts";
import {
  type PushTarget,
  pushChoices,
  pushRemote,
  resolvePushTarget,
} from "#web/features/remote-sync/push-target.ts";
import type { ResetActionId } from "#web/features/reset/reset-actions.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { newWorktreeStart } from "#web/features/worktrees/worktrees.ts";

export interface RefActionRow {
  readonly id: string;
  readonly name: string;
  readonly target: RepositoryRefTarget;
  readonly upstream?: BranchUpstream;
}

export type RefAction = Action<
  | "checkout"
  | "toggleHistory"
  | "compare"
  | "create"
  | "merge"
  | `merge.${MergeMode}`
  | RebaseActionId
  | ResetActionId
  | "pull"
  | "push"
  | `push:${string}`
  | "showReflog"
  | "pullRequests"
  | "openPullRequest"
  | `openPullRequest:${number}`
  | "linkPullRequest"
  | "newBranch"
  | "newWorktree"
  | "removeWorktree"
  | "unlockWorktree"
  | "copyName"
  | "rename"
  | "setUpstream"
  | "settle"
  | "delete"
  | "deleteLocal"
  | `deleteOn:${string}`
  | "deleteBoth"
  | "pushTags"
  | `pushTag:${string}`
>;

export interface RefActionAccess {
  readonly activeWorktreePath: string;
  readonly writable: boolean;
  readonly checkoutBlocked: string | undefined;
}

export interface RefActionHandlers {
  readonly checkout: (target: RepositoryRefTarget) => void;
  readonly toggleHistory: (
    target: RepositoryRefTarget,
  ) => RefAction | undefined;
  readonly compare: (target: RepositoryRefTarget) => RefAction | undefined;
  readonly merge: (target: RepositoryRefTarget) => RefAction | undefined;
  readonly rebase: (target: RepositoryRefTarget) => RefAction | undefined;
  readonly reset: (target: RepositoryRefTarget) => RefAction | undefined;
  readonly showReflog: (branch: string) => void;
  readonly pullRequests: (target: RepositoryRefTarget) => readonly RefAction[];
  readonly pull:
    | { readonly pulling: boolean; readonly run: (branch: string) => void }
    | undefined;
  readonly push: BranchPushHandler | undefined;
  readonly pushTags: TagPushHandler | undefined;
  readonly settle: (names: readonly string[], settled: boolean) => void;
  readonly copyNames: (names: readonly string[]) => void;
  readonly worktrees: {
    readonly open: (start: WorktreeStart) => void;
    readonly ask: (start: WorktreeStart) => void;
    readonly remove: (worktree: RepositoryWorktree) => void;
    readonly unlock: (worktree: RepositoryWorktree) => void;
  };
  readonly editing: Pick<
    RefEditing,
    "draft" | "startRename" | "startUpstream"
  > & {
    readonly deletion: Pick<RefEditing["deletion"], "request">;
  };
}

export interface BranchPushHandler {
  readonly pushing: boolean;
  readonly run: (target: PushTarget) => void;
}

export interface TagPushHandler {
  readonly pushing: boolean;
  readonly run: (tags: readonly string[], remote: string) => void;
}

export function refActions(
  row: RefActionRow,
  refs: RepositoryRefs,
  { activeWorktreePath, writable, checkoutBlocked }: RefActionAccess,
  {
    checkout,
    toggleHistory,
    compare,
    merge,
    rebase,
    reset,
    pull,
    push,
    pushTags,
    showReflog,
    pullRequests,
    copyNames,
    settle,
    worktrees,
    editing,
  }: RefActionHandlers,
): readonly RefAction[] {
  const readOnly = writable ? undefined : "Read only";
  const target = row.target;
  const startPoint = refStartPoint(target, refs);
  const mergeAction = merge(target);
  const rebaseAction = rebase(target);
  const resetAction = reset(target);
  const historyAction = toggleHistory(target);
  const compareAction = compare(target);
  const pullRequestActions = pullRequests(target);
  const { request } = editing.deletion;
  const branch =
    target._tag === "LocalBranch"
      ? refs.branches.find(({ name }) => name === target.name)
      : undefined;
  const holder = branch?.worktreePath;
  const activation = resolveRefActivation(refs, activeWorktreePath, target);
  const here = activation._tag === "AlreadyCurrent";
  const newWorktree = newWorktreeStart(refs, target);
  const linked = refs.worktrees.find(
    ({ main, path }) => !main && path === holder,
  );
  const common: readonly RefAction[] = [
    ...(here
      ? []
      : [
          action({
            id: "checkout",
            label: "Switch",
            reason:
              activation._tag !== "Checkout"
                ? undefined
                : (readOnly ??
                  (activation.worktreePath === activeWorktreePath
                    ? checkoutBlocked
                    : undefined)),
            keys: shortcutKeys("checkout"),
            run: () => checkout(target),
          }),
        ]),
    ...(newWorktree === undefined
      ? []
      : [
          action({
            id: "newWorktree",
            label: here ? "Create worktree" : "Create worktree…",
            reason: readOnly ?? (here ? checkoutBlocked : undefined),
            keys: shortcutKeys("newWorktree"),
            run: () => (here ? worktrees.open : worktrees.ask)(newWorktree),
          }),
        ]),
    ...(historyAction === undefined ? [] : [historyAction]),
    ...(compareAction === undefined ? [] : [compareAction]),
    ...(pull === undefined ||
    target._tag !== "LocalBranch" ||
    row.upstream === undefined
      ? []
      : [pullAction(target.name, holder !== undefined, row.upstream, pull)]),
    ...(push === undefined || target._tag !== "LocalBranch"
      ? []
      : pushActions(resolvePushTarget(refs, target.name), readOnly, push)),
    ...(target._tag !== "LocalBranch"
      ? []
      : [
          action({
            id: "showReflog",
            label: "Show reflog",
            run: () => showReflog(target.name),
          }),
        ]),
    ...pullRequestActions,
    ...[mergeAction, rebaseAction, resetAction].filter(
      (operation) => operation !== undefined,
    ),
    createMenu([
      action({
        id: "newBranch",
        label: "Branch…",
        group: "edit",
        reason:
          readOnly ?? (startPoint === undefined ? "No commits yet" : undefined),
        run: () => {
          if (startPoint !== undefined) editing.draft("branch", startPoint);
        },
      }),
    ]),
    copyNameAction([target], copyNames),
  ];
  if (target._tag === "Tag") {
    return [
      ...common,
      ...pushTagActions([target.name], tagRemotes(refs), readOnly, pushTags),
      ...tagDeleteMenu([target.name], refs, readOnly, request),
    ];
  }
  if (target._tag === "RemoteBranch") {
    return [...common, ...remoteDeleteMenu([target], refs, readOnly, request)];
  }
  if (branch === undefined) return common;
  const elsewhere =
    branch.worktreePath !== undefined &&
    branch.worktreePath !== activeWorktreePath
      ? "In another worktree"
      : undefined;
  const lockReason =
    linked?.locked === undefined
      ? undefined
      : linked.locked === ""
        ? "Worktree locked"
        : `Worktree locked: ${linked.locked}`;
  const checkedOut =
    readOnly ??
    lockReason ??
    (holder === undefined || linked !== undefined ? undefined : "Checked out");
  return [
    ...common,
    action({
      id: "rename",
      label: "Rename…",
      group: "edit",
      reason: readOnly ?? elsewhere,
      keys: shortcutKeys("rename"),
      run: () => editing.startRename(branch, row.id),
    }),
    ...(refs.remoteBranches.length === 0 && branch.upstream === undefined
      ? []
      : [
          action({
            id: "setUpstream",
            label: "Set upstream…",
            group: "edit",
            reason: readOnly,
            run: () => editing.startUpstream(branch, row.id),
          }),
        ]),
    ...settleActions([branch], refs, activeWorktreePath, readOnly, settle),
    ...(linked === undefined
      ? []
      : [
          ...(linked.locked === undefined
            ? []
            : [
                action({
                  id: "unlockWorktree",
                  label: "Unlock worktree",
                  group: "edit",
                  reason: readOnly,
                  run: () => worktrees.unlock(linked),
                }),
              ]),
          action({
            id: "removeWorktree",
            label: "Remove worktree",
            group: "delete",
            reason: readOnly ?? lockReason,
            run: () => worktrees.remove(linked),
          }),
        ]),
    ...branchDeleteMenu([branch], refs, { checkedOut, readOnly }, request),
  ];
}

export function selectedRefActions(
  targets: readonly RepositoryRefTarget[],
  refs: RepositoryRefs,
  {
    activeWorktreePath,
    writable,
  }: Pick<RefActionAccess, "activeWorktreePath" | "writable">,
  {
    copyNames,
    editing,
    pushTags,
    settle,
  }: Pick<RefActionHandlers, "copyNames" | "editing" | "pushTags" | "settle">,
): readonly RefAction[] {
  const readOnly = !writable
    ? "Read only"
    : targets.length > maxRefsPerCommand
      ? `Over ${maxRefsPerCommand.toLocaleString()} selected`
      : undefined;
  const { request } = editing.deletion;
  const copy = copyNameAction(targets, copyNames);
  const [first] = targets;
  if (first?._tag === "Tag") {
    const names = targets.map(({ name }) => name);
    return [
      copy,
      ...pushTagActions(names, tagRemotes(refs), readOnly, pushTags),
      ...tagDeleteMenu(names, refs, readOnly, request),
    ];
  }
  if (first?._tag === "RemoteBranch")
    return [
      copy,
      ...remoteDeleteMenu(
        targets.filter((target) => target._tag === "RemoteBranch"),
        refs,
        readOnly,
        request,
      ),
    ];
  const selected = new Set(targets.map(({ name }) => name));
  const branches = refs.branches.filter(({ name }) => selected.has(name));
  const checkedOut =
    readOnly ??
    (branches.some(({ worktreePath }) => worktreePath !== undefined)
      ? "Checked out"
      : undefined);
  return [
    copy,
    ...settleActions(branches, refs, activeWorktreePath, readOnly, settle),
    ...branchDeleteMenu(branches, refs, { checkedOut, readOnly }, request),
  ];
}

function copyNameAction(
  targets: readonly RepositoryRefTarget[],
  copyNames: RefActionHandlers["copyNames"],
): RefAction {
  return {
    ...action({
      id: "copyName",
      label: targets.length === 1 ? "Copy name" : "Copy names",
      keys: shortcutKeys("copyName"),
      group: "edit",
      run: () => copyNames(targets.map(refTargetName)),
    }),
    takesFocus: false,
  };
}

function settleActions(
  branches: readonly LocalBranch[],
  refs: RepositoryRefs,
  activeWorktreePath: string,
  readOnly: string | undefined,
  settle: RefActionHandlers["settle"],
): readonly RefAction[] {
  const current = activeHead(refs, activeWorktreePath)?.branch;
  const kept = new Set([
    current,
    ...(refs.remoteDefaultBranches ?? []).map(({ name }) => name),
  ]);
  const settled = branches.filter((branch) => branch.settled !== undefined);
  const active = branches.filter(
    ({ name, settled }) => settled === undefined && !kept.has(name),
  );
  const moved = active.length > 0 ? active : settled;
  if (moved.length === 0) return [];
  const settling = moved === active;
  return [
    action({
      id: "settle",
      label: settling
        ? "Move to Settled"
        : moved.every(({ name }) => name === current)
          ? "Keep in Local"
          : "Move to Local",
      group: "edit",
      reason: readOnly,
      run: () =>
        settle(
          moved.map(({ name }) => name),
          settling,
        ),
    }),
  ];
}

function pullAction(
  branch: string,
  checkedOut: boolean,
  { ahead = 0, behind = 0, gone }: BranchUpstream,
  pull: NonNullable<RefActionHandlers["pull"]>,
): RefAction {
  const reason = gone
    ? "Remote branch deleted"
    : !checkedOut && ahead > 0 && behind > 0
      ? "Diverged"
      : undefined;
  return {
    id: "pull",
    label:
      behind > 0
        ? `Pull ${behind.toLocaleString()} ${behind === 1 ? "commit" : "commits"}`
        : checkedOut
          ? "Pull"
          : "Fetch and fast-forward",
    enabled: !pull.pulling && reason === undefined,
    ...(reason === undefined ? {} : { reason }),
    run: () => pull.run(branch),
  };
}

function pushActions(
  target: PushTarget | undefined,
  readOnly: string | undefined,
  push: BranchPushHandler,
): readonly RefAction[] {
  if (target?.tip === undefined) return [];
  const { upstream } = target;
  const item = (
    id: "push" | `push:${string}`,
    label: string,
    choice: PushTarget,
    reason = readOnly,
  ): RefAction => ({
    id,
    label,
    enabled: !push.pushing && reason === undefined,
    ...(reason === undefined ? {} : { reason }),
    run: () => push.run(choice),
  });
  if (upstream !== undefined && !upstream.gone) {
    if (upstream.ahead === 0) return [];
    return [
      item(
        "push",
        `Push ${upstream.ahead} ${upstream.ahead === 1 ? "commit" : "commits"}`,
        target,
        upstream.behind > 0 ? "Diverged" : readOnly,
      ),
    ];
  }
  const [first, ...others] = pushChoices(target);
  if (others.length === 0)
    return [item("push", `Push to ${pushRemote(first)}`, first)];
  return [
    submenu(
      { id: "push", label: "Push" },
      [first, ...others].map((choice) =>
        item(`push:${pushRemote(choice)}`, `To ${pushRemote(choice)}`, choice),
      ),
    ),
  ];
}

function pushTagActions(
  names: readonly string[],
  remotes: readonly string[],
  readOnly: string | undefined,
  pushTags: TagPushHandler | undefined,
): readonly RefAction[] {
  const subject = names.length === 1 ? "" : " tags";
  const reason =
    readOnly ??
    (pushTags === undefined ? "Unavailable" : undefined) ??
    (pushTags?.pushing ? "Pushing" : undefined);
  if (remotes.length === 0)
    return [
      action({
        id: "pushTag:",
        label: `Push${subject}`,
        group: "edit",
        reason: "No remotes",
        run: () => undefined,
      }),
    ];
  const push = (remote: string, label: string) =>
    action({
      id: `pushTag:${remote}`,
      label,
      group: "edit",
      reason,
      run: () => pushTags?.run(names, remote),
    });
  const [only] = remotes;
  if (remotes.length === 1 && only !== undefined)
    return [push(only, `Push${subject} to ${only}`)];
  return [
    submenu(
      { id: "pushTags", label: `Push${subject}`, group: "edit" },
      remotes.map((remote) => push(remote, `To ${remote}`)),
    ),
  ];
}

export function checkoutCommitAction(
  oid: string,
  connected: boolean,
  blocked: string | undefined,
): Action {
  return {
    id: "checkout",
    label: "Switch to commit",
    enabled: connected && blocked === undefined,
    ...(blocked === undefined ? {} : { reason: blocked }),
    run: () =>
      refIntents.emit({ _tag: "Checkout", target: { _tag: "Commit", oid } }),
  };
}

export function createRefMenu(
  oid: string,
  {
    connected,
    writable,
  }: { readonly connected: boolean; readonly writable: boolean },
  { branchOnly = false } = {},
): Action | undefined {
  if (!writable) return undefined;
  const here = { group: "edit", enabled: connected } as const;
  const draft = (kind: RefKind, label: string): Action => ({
    ...here,
    id: `${kind}.createHere`,
    label,
    run: () => refIntents.emit({ _tag: "DraftRef", kind, oid }),
  });
  const branch = draft("branch", "Branch…");
  return createMenu(branchOnly ? [branch] : [branch, draft("tag", "Tag…")]);
}

function createMenu<Id extends string>(
  choices: readonly [Action<Id>, ...Action<Id>[]],
): Action<Id | "create"> {
  const [first, ...others] = choices;
  return others.length === 0
    ? { ...first, label: `New ${first.label.toLowerCase()}` }
    : submenu<Id | "create">(
        { id: "create", label: "Create", group: "edit" },
        choices,
      );
}

const maxRefsPerCommand = 1_000;

import { IconPlus } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { WorktreeStart } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { NamePhrase } from "#web/components/ui/middle-cut-name.tsx";
import {
  type BranchChoice,
  BranchChoiceLabel,
  branchChoices,
  checkoutTarget,
  isCurrent,
  openedBranch,
  searchBranches,
  shownBranches,
} from "#web/features/branch-picker/branch-choices.tsx";
import type { PickerOptions } from "#web/features/branch-picker/picker-list.tsx";
import { commandPrefix } from "#web/features/commands/commands.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  useCurrentBranch,
  useOperationInProgress,
} from "#web/features/operation-recovery/use-operation.ts";
import type { RefActivation } from "#web/features/refs/ref-activation.ts";
import {
  refFailureMessages,
  refNameFrom,
  refNameProblem,
  type StartPoint,
  unbornProblem,
} from "#web/features/refs/ref-kinds.ts";
import { resolveRefActivation } from "#web/features/refs/repository-refs.ts";
import { worktreeNames } from "#web/features/worktrees/worktree-names.ts";
import { useNewBranchDefaults } from "#web/features/worktrees/worktree-settings.ts";
import {
  newWorktreeStart,
  useNewWorktree,
} from "#web/features/worktrees/worktrees.ts";
import { ageLabel, useNow } from "#web/lib/age-label.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

export interface BranchOperation {
  readonly field: string;
  readonly branch: string;
  readonly actionFor: (target: BranchChoice["target"]) => Action | undefined;
  readonly inspect?: (target: BranchChoice["target"]) => void;
}

export function useBranchOptions({
  activation,
  dates,
  onClose,
  operation,
  query,
  recent,
  refs,
  start,
  worktreePath,
}: {
  readonly activation: RefActivation;
  readonly dates: ReadonlyMap<string, number>;
  readonly onClose: () => void;
  readonly operation: BranchOperation | undefined;
  readonly query: string;
  readonly recent: readonly string[];
  readonly refs: RepositoryRefs;
  readonly start: StartPoint | undefined;
  readonly worktreePath: string;
}): PickerOptions & {
  readonly longestName: number;
  readonly matched: boolean;
} {
  const errorToast = useErrorToast();
  const create = useCommand(RepositoryBranchesApi.create);
  const newWorktree = useNewWorktree();
  const defaults = useNewBranchDefaults();
  const blocked = useOperationInProgress();
  const newName = refNameFrom(query);
  const active = useCurrentBranch().name;
  const longestName = useMemo(
    () =>
      Math.max(...branchChoices(refs, active).map(({ id }) => id.length), 0),
    [active, refs],
  );
  const everyRemote = operation !== undefined;
  const ordered = useMemo(
    () =>
      newestFirst(
        branchChoices(refs, active, everyRemote),
        active,
        everyRemote ? [] : recent,
        dates,
      ),
    [active, dates, everyRemote, recent, refs],
  );
  const matches = query.startsWith(commandPrefix)
    ? []
    : searchBranches(refs, ordered, query);
  const choices = matches.slice(0, shownBranches);
  const now = useNow();
  const ageOf = ({ tip }: BranchChoice) => {
    const committed = tip === undefined ? undefined : dates.get(tip);
    return committed === undefined ? undefined : ageLabel(committed, now);
  };
  const exists =
    refs.branches.some(({ name }) => name === newName) ||
    refs.remoteBranches.some(
      ({ name, remote }) => `${remote}/${name}` === newName,
    );
  const missing = newName !== "" && !exists;
  const nameProblem = !missing
    ? undefined
    : start === undefined
      ? unbornProblem
      : refNameProblem("branch", newName, refs.branches);
  const searching = nameProblem !== undefined && choices.length > 0;
  const problem = searching ? undefined : nameProblem;
  const creatable = missing && start !== undefined && !searching;
  const canSwitch = ({ target }: BranchChoice) => {
    if (activation.offline(target)) return false;
    const opens = resolveRefActivation(refs, worktreePath, target);
    return (
      blocked === undefined ||
      opens._tag !== "Checkout" ||
      opens.worktreePath !== worktreePath
    );
  };
  const canCreate =
    creatable &&
    problem === undefined &&
    blocked === undefined &&
    !defaults.loading &&
    create.canRun;
  const eligible = choices.findIndex(
    (choice) => !isCurrent(choice, active) && canSwitch(choice),
  );
  const [first] = choices;
  const exact =
    first !== undefined && first.id === openedBranch(refs, matches, newName);
  const startIndex =
    exact || choices.length === 1
      ? 0
      : query === ""
        ? eligible
        : Math.max(eligible, 0);
  const [opened] = useState({ refs, start });
  const before = useMemo(
    () =>
      new Map(
        branchChoices(opened.refs, undefined, true).map((choice) => [
          optionId(choice),
          choice,
        ]),
      ),
    [opened],
  );
  const [accepted, setAccepted] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const checked = (
    id: string,
    { was, is, change }: Record<"was" | "is" | "change", string>,
    run: () => void,
  ) => ({
    run:
      (accepted.get(id) ?? was) === is
        ? run
        : () => setAccepted((known) => new Map(known).set(id, is)),
    moved: accepted.has(id) ? change : undefined,
  });
  const fromStart = (tip?: string, tipBefore = tip) => ({
    was: `${opened.start?.label} ${opened.start?.oid} ${tipBefore}`,
    is: `${start?.label} ${start?.oid} ${tip}`,
    change:
      opened.start?.label !== start?.label
        ? `${start?.label} is now checked out`
        : tip !== undefined && tip !== tipBefore
          ? `Now at ${tip.slice(0, 8)}`
          : `${start?.label} is now at ${start?.oid.slice(0, 8)}`,
  });
  const place = (choice: BranchChoice) => {
    const elsewhere = ({ worktreePath: path }: BranchChoice) =>
      path === worktreePath ? undefined : path;
    const path = elsewhere(choice);
    const last = elsewhere(before.get(optionId(choice)) ?? choice);
    const names =
      path === last
        ? undefined
        : worktreeNames([
            ...refs.worktrees,
            ...(last === undefined ? [] : [{ path: last }]),
          ]);
    return {
      was: last ?? "",
      is: path ?? "",
      change:
        path === undefined
          ? "No longer in a worktree"
          : `Now opens ${names?.get(path)}`,
    };
  };
  const createBranch = async () => {
    if (start === undefined) return;
    onClose();
    const created = await create.run({
      name: newName,
      startPoint: start.oid,
      inWorktree: false,
    });
    errorToast.failure("createBranch", created, refFailureMessages(newName));
    if (created._tag === "Ok" && defaults.follow)
      activation.select({ _tag: "LocalBranch", name: newName });
  };
  const openWorktree = (opened: WorktreeStart) => {
    onClose();
    void newWorktree.open(opened, defaults.follow || opened.name === active);
  };
  const createInWorktree = () => {
    if (start !== undefined)
      openWorktree({ _tag: "NewBranch", name: newName, startPoint: start.oid });
  };
  const creation = checked("create", fromStart(), () => {
    if (defaults.inWorktree) createInWorktree();
    else void createBranch();
  });
  const creationInWorktree = checked("create", fromStart(), createInWorktree);
  const inWorktree = (choice: BranchChoice) => {
    const opened = newWorktreeStart(refs, checkoutTarget(refs, choice, query));
    return opened === undefined || !newWorktree.canRun || defaults.loading
      ? undefined
      : () => openWorktree(opened);
  };
  const groupStarts = (list: readonly BranchChoice[], index: number) =>
    index > 0 &&
    list[index]?.target._tag === "RemoteBranch" &&
    list[index - 1]?.target._tag !== "RemoteBranch";
  if (operation !== undefined) {
    const others = matches.filter((choice) => !isCurrent(choice, active));
    const sources = others.slice(0, shownBranches);
    const reachable = sources
      .map(({ target }) => operation.actionFor(target))
      .findIndex((action) => action?.enabled || action?.pending);
    const checking =
      sources[reachable] !== undefined &&
      operation.actionFor(sources[reachable].target)?.enabled === false;
    return {
      label: "Branches",
      field: operation.field,
      lead: <NamePhrase phrase={operation.field} name={operation.branch} />,
      placeholder: "Find a branch",
      longestName,
      matched: true,
      start: sources.length === 0 || checking ? -1 : Math.max(reachable, 0),
      options: sources.map((choice, index) => {
        const action = operation.actionFor(choice.target);
        const id = optionId(choice);
        const { run, moved } = checked(
          id,
          fromStart(choice.tip, before.get(id)?.tip),
          () => {
            onClose();
            action?.run();
          },
        );
        return {
          id,
          apart: groupStarts(sources, index),
          disabled: action?.enabled !== true,
          pending: action?.pending === true,
          content: (
            <BranchChoiceLabel
              age={
                action === undefined
                  ? "Up to date"
                  : (action.reason ?? moved ?? action.detail ?? ageOf(choice))
              }
              choice={choice}
              current={false}
            />
          ),
          inspect: () => operation.inspect?.(choice.target),
          run,
        };
      }),
      notes: sources.length === 0 ? ["No matching branches"] : moreThan(others),
    };
  }
  return {
    label: "Branches",
    field: "Find or create a branch",
    longestName,
    matched: matches.length > 0,
    start: choices.length === 0 ? -1 : startIndex,
    options: [
      ...choices.map((choice, index) => {
        const id = optionId(choice);
        const { run, moved } = checked(id, place(choice), () => {
          activation.select(checkoutTarget(refs, choice, query));
          onClose();
        });
        return {
          id,
          apart: groupStarts(choices, index),
          current: isCurrent(choice, active),
          disabled: !canSwitch(choice),
          content: (
            <BranchChoiceLabel
              age={isCurrent(choice, active) ? undefined : ageOf(choice)}
              choice={choice}
              current={isCurrent(choice, active)}
              moved={moved}
            />
          ),
          run,
          inWorktree: inWorktree(choice),
        };
      }),
      ...(creatable
        ? [
            {
              id: "create",
              disabled: !canCreate,
              problem,
              content: (
                <>
                  <IconPlus aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="min-w-0 wrap-anywhere">
                    Create <strong className="font-semibold">{newName}</strong>{" "}
                    from {start?.label}
                  </span>
                  {creation.moved === undefined ? null : (
                    <span className="ml-auto shrink-0 text-meta text-muted-foreground">
                      {creation.moved}
                    </span>
                  )}
                </>
              ),
              run: creation.run,
              inWorktree: newWorktree.canRun
                ? creationInWorktree.run
                : undefined,
            },
          ]
        : []),
    ],
    notes: [
      ...(create.canRun ? [] : ["Reconnect to switch branches."]),
      ...(blocked === undefined || !create.canRun ? [] : [blocked]),
      ...moreThan(matches),
      ...(problem !== undefined && !creatable ? [problem] : []),
    ],
  };
}

function optionId({ id, target }: BranchChoice) {
  return `${target._tag}:${id}`;
}

function moreThan({ length }: readonly BranchChoice[]) {
  return length > shownBranches
    ? [`${(length - shownBranches).toLocaleString()} more`]
    : [];
}

function newestFirst(
  choices: readonly BranchChoice[],
  active: string | undefined,
  recent: readonly string[],
  dates: ReadonlyMap<string, number>,
) {
  const recentRank = (name: string) => {
    const index = recent.indexOf(name);
    return index < 0 ? recent.length + 1 : index + 1;
  };
  const rank = (choice: BranchChoice) =>
    isCurrent(choice, active)
      ? 0
      : choice.target._tag !== "LocalBranch"
        ? recent.length + 2
        : recentRank(choice.target.name);
  const date = ({ tip = "" }: BranchChoice) => dates.get(tip) ?? 0;
  return choices.toSorted(
    (left, right) => rank(left) - rank(right) || date(right) - date(left),
  );
}

import { skipToken } from "@tanstack/react-query";
import { useState } from "react";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { StartRebase } from "#contracts/repository-operations/repository-operations.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useOperationStart } from "#web/features/operation-recovery/use-operation.ts";
import type { RebasePlanTarget } from "#web/features/rebase/rebase-plan.ts";
import {
  type RefSource,
  type RefSourceTarget,
  refSource,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import type { HistoryRange } from "#web/features/repository-history/history-graph.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useOpenChanges } from "#web/features/working-changes/show-change.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export type RebaseActionId = "rebase" | "rebase.onto" | "rebase.interactive";

interface RebaseChoice {
  readonly action: Action<RebaseActionId>;
  readonly alone: string;
}

export interface RebaseActions {
  readonly actionFor: (
    target: RefSourceTarget,
  ) => Action<RebaseActionId> | undefined;
  readonly inspect: (target: RefSourceTarget) => void;
  readonly moving: (target: RefSourceTarget) => readonly string[];
}

export function useRebaseStart() {
  const command = useOperationStart("Rebasing…");
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const openChanges = useOpenChanges();
  const run = async (
    head: { readonly commit: string; readonly branch?: string | undefined },
    operation: Omit<StartRebase, "_tag">,
    subject?: string,
  ) => {
    const result = await command.run(
      {
        expectedHead: head.commit,
        expectedBranch: head.branch ?? null,
        operation: { _tag: "Rebase", ...operation },
      },
      subject,
    );
    if (result._tag !== "Ok") {
      errorToast.failure("rebase", result);
      return;
    }
    if (result.value.stashKept)
      statusToast.warning(
        "rebase",
        `Rebased ${head.branch ?? "HEAD"}`,
        "Git couldn't fully restore your local changes. A copy is saved in Stashes.",
        openChanges(),
      );
    return result.value;
  };
  return {
    ...command,
    run,
    submittingPlan:
      command.pending?._tag === "Rebase" && command.pending.plan !== undefined,
  };
}

export function useRebaseActions(
  history: Pick<RepositoryHistory, "ask"> | undefined,
  openPlan?: (target: RebasePlanTarget) => void,
) {
  const scope = useRepositoryScope();
  const { refs } = useScopedRepositoryRefs();
  const command = useRebaseStart();
  const { head } = command;
  const branch = head?.branch ?? "HEAD";
  const [inspected, setInspected] = useState(false);
  const [range, setRange] = useState<{
    readonly key: string;
    readonly value: HistoryRange | undefined;
  }>();
  const changed = useChangedFileCount(inspected);
  const unpushed = unpushedCount(refs, head?.branch);
  const sourceOf = (target: RefSourceTarget) =>
    refs === undefined ? undefined : refSource(refs, target);
  const rangeKey = (source: RefSource) =>
    head === undefined ? undefined : `${source.commit}:${head.commit}`;
  const known = (source: RefSource) =>
    range !== undefined && range.key === rangeKey(source)
      ? range.value
      : undefined;

  const inspect = (target: RefSourceTarget) => {
    setInspected(true);
    const source = sourceOf(target);
    const key = source === undefined ? undefined : rangeKey(source);
    if (
      history === undefined ||
      source === undefined ||
      head === undefined ||
      key === undefined ||
      range?.key === key
    )
      return;
    void history
      .ask({
        _tag: "Range",
        head: head.commit,
        onto: source.commit,
      })
      .then(
        (value) => setRange({ key, value }),
        () => setRange({ key, value: undefined }),
      );
  };

  const ontoFor = (target: RefSourceTarget): RebaseChoice | undefined => {
    const source = sourceOf(target);
    if (
      source === undefined ||
      head === undefined ||
      scope?.writable !== true ||
      source.commit === head.commit
    )
      return undefined;
    const planned = known(source);
    if (planned?.based && typeof target === "string") return undefined;
    const reason =
      head.branch === undefined
        ? "Detached HEAD"
        : (command.blocked ??
          (planned?.based
            ? "Already on it"
            : changed === undefined
              ? "Checking changes…"
              : undefined));
    return {
      alone: `Rebase ${branch} onto here`,
      action: {
        id: "rebase.onto",
        label: "Onto here",
        enabled: reason === undefined,
        ...(reason === undefined ? {} : { reason }),
        ...(planned !== undefined && planned.count > unpushed
          ? { detail: "Needs a force push" }
          : {}),
        run: () =>
          void command.run(head, {
            onto: { ref: source.ref, commit: source.commit },
            stash: (changed ?? 0) > 0,
          }),
      },
    };
  };

  const interactiveFor = (
    target: RefSourceTarget,
  ): RebaseChoice | undefined => {
    const source = sourceOf(target);
    if (
      openPlan === undefined ||
      source === undefined ||
      head === undefined ||
      scope?.writable !== true
    )
      return undefined;
    const planned = known(source);
    const from = typeof target === "string" && planned?.based === true;
    if (planned?.count === 0 && !from) return undefined;
    const reason =
      head.branch === undefined ? "Detached HEAD" : command.blocked;
    const plan: RebasePlanTarget = {
      ref: from ? null : source.ref,
      commit: source.commit,
      from,
    };
    return {
      alone: from
        ? `Rebase ${branch} interactively from here`
        : `Rebase ${branch} interactively onto here`,
      action: {
        id: "rebase.interactive",
        label: from ? "Interactive from here" : "Interactive onto here",
        enabled: reason === undefined,
        ...(reason === undefined ? {} : { reason }),
        run: () => openPlan(plan),
      },
    };
  };

  const actionFor = (
    target: RefSourceTarget,
  ): Action<RebaseActionId> | undefined => {
    const choices = [ontoFor(target), interactiveFor(target)].filter(
      (choice) => choice !== undefined,
    );
    const [only] = choices;
    if (only === undefined) return undefined;
    if (choices.length === 1)
      return { ...only.action, label: only.alone, group: "operation" };
    return submenu(
      {
        id: "rebase",
        label: `Rebase ${branch}`,
        group: "operation",
      },
      choices.map(({ action }) => action),
    );
  };

  const moving = (target: RefSourceTarget) => {
    const source = sourceOf(target);
    const planned = source === undefined ? undefined : known(source);
    if (source === undefined || planned === undefined) return [];
    return planned.based && typeof target === "string"
      ? [...planned.moving, source.commit]
      : planned.moving;
  };

  return { actionFor, inspect, moving, submittingPlan: command.submittingPlan };
}

export function unpushedCount(
  refs: RepositoryRefs | undefined,
  branch: string | undefined,
) {
  const upstream = refs?.branches.find(({ name }) => name === branch)?.upstream;
  return upstream === undefined || upstream.gone
    ? Infinity
    : (upstream.ahead ?? 0);
}

export function useChangedFileCount(enabled: boolean) {
  const scope = useRepositoryScope();
  const changes = useEnvironmentQuery(
    RepositoryChangesApi.read,
    scope === undefined || !enabled
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          amend: false,
        },
    { changes: "index" },
  );
  return changes.data === undefined
    ? undefined
    : new Set(
        [...changes.data.staged, ...changes.data.unstaged]
          .filter(({ status }) => status !== "?")
          .map(({ path }) => path),
      ).size;
}

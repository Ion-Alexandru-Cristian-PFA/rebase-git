import { skipToken } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { StartRebase } from "#contracts/repository-operations/repository-operations.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useOperationStart } from "#web/features/operation-recovery/use-operation.ts";
import type { RebasePlanRequest } from "#web/features/rebase/rebase-plan.ts";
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
  readonly fromHere: (oid: string) => Action<RebaseActionId> | undefined;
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
        "Local changes not restored. Saved in Stashes.",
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
  openPlan?: (plan: RebasePlanRequest) => void,
) {
  const scope = useRepositoryScope();
  const { refs } = useScopedRepositoryRefs();
  const command = useRebaseStart();
  const { head } = command;
  const branch = head?.branch ?? "HEAD";
  const [inspected, setInspected] = useState(false);
  const [ranges, setRanges] = useState<
    ReadonlyMap<string, HistoryRange | "failed">
  >(new Map());
  const changes = useChangedFiles(inspected);
  const changed = changes.count;
  const sourceOf = (target: RefSourceTarget) =>
    refs === undefined ? undefined : refSource(refs, target);
  const rangeKey = (source: RefSource) =>
    head === undefined ? undefined : `${source.commit}:${head.commit}`;
  const known = (source: RefSource) => {
    const range = ranges.get(rangeKey(source) ?? "");
    return range === "failed" ? undefined : range;
  };

  const asked = useRef(new Map<string, RefSourceTarget>());
  const inspect = (target: RefSourceTarget) => {
    setInspected(true);
    if (changes.failed) changes.retry();
    const source = sourceOf(target);
    const key = source === undefined ? undefined : rangeKey(source);
    if (source !== undefined)
      asked.current.set(source.ref ?? source.commit, target);
    if (
      history === undefined ||
      source === undefined ||
      head === undefined ||
      key === undefined ||
      (ranges.get(key) ?? "failed") !== "failed"
    )
      return;
    const learn = (value: HistoryRange | "failed") =>
      setRanges((before) => new Map(before).set(key, value));
    void history
      .ask({
        _tag: "Range",
        head: head.commit,
        onto: source.commit,
      })
      .then(
        (value) => learn(value ?? "failed"),
        () => learn("failed"),
      );
  };
  const inspectAgain = useEffectEvent(() => {
    for (const target of asked.current.values()) inspect(target);
  });
  useEffect(() => {
    if (head?.commit !== undefined && refs !== undefined) inspectAgain();
  }, [head?.commit, refs]);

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
    const checking =
      history !== undefined && !ranges.has(rangeKey(source) ?? "");
    if (planned?.based && typeof target === "string") return undefined;
    const reason =
      head.branch === undefined
        ? "Detached HEAD"
        : (command.blocked ??
          (planned?.based
            ? "Already on it"
            : changes.failed
              ? "Changes unavailable"
              : undefined));
    const pending = reason === undefined && (changed === undefined || checking);
    return {
      alone: `Rebase ${branch} onto here`,
      action: {
        id: "rebase.onto",
        label: "Rebase",
        enabled: reason === undefined && !pending,
        ...(reason === undefined ? {} : { reason }),
        pending,
        run: () =>
          void command.run(head, {
            onto: { ref: source.ref, commit: source.commit },
            stash: (changed ?? 0) > 0,
          }),
      },
    };
  };

  const interactive = (plan: RebasePlanRequest) => {
    const reason =
      head?.branch === undefined ? "Detached HEAD" : command.blocked;
    return {
      id: "rebase.interactive" as const,
      enabled: reason === undefined,
      ...(reason === undefined ? {} : { reason }),
      run: () => openPlan?.(plan),
    };
  };

  const interactiveOnto = (
    target: RefSourceTarget,
  ): RebaseChoice | undefined => {
    const source = sourceOf(target);
    if (
      openPlan === undefined ||
      source === undefined ||
      head === undefined ||
      scope?.writable !== true ||
      isBehindHead(target) ||
      known(source)?.count === 0
    )
      return undefined;
    return {
      alone: `Rebase ${branch} interactively onto here…`,
      action: {
        ...interactive({ ref: source.ref, commit: source.commit, from: false }),
        label: "Interactively…",
      },
    };
  };

  const isBehindHead = (target: RefSourceTarget) => {
    const source = sourceOf(target);
    return (
      typeof target === "string" &&
      source !== undefined &&
      known(source)?.based === true
    );
  };

  const fromHere = (oid: string): Action<RebaseActionId> | undefined =>
    openPlan === undefined || scope?.writable !== true || !isBehindHead(oid)
      ? undefined
      : {
          ...interactive({ ref: null, commit: oid, from: true }),
          label: "Interactive rebase from here…",
        };

  const actionFor = (
    target: RefSourceTarget,
  ): Action<RebaseActionId> | undefined => {
    const choices = [ontoFor(target), interactiveOnto(target)].filter(
      (choice) => choice !== undefined,
    );
    const [only] = choices;
    if (only === undefined) return undefined;
    if (choices.length === 1)
      return { ...only.action, label: only.alone, group: "operation" };
    return submenu(
      {
        id: "rebase",
        label: `Rebase ${branch} onto here`,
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

  return {
    actionFor,
    fromHere,
    inspect,
    moving,
    submittingPlan: command.submittingPlan,
  };
}

export function useChangedFiles(enabled: boolean) {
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
    { changes: "worktree" },
  );
  const count =
    changes.data === undefined
      ? undefined
      : new Set(
          [...changes.data.staged, ...changes.data.unstaged]
            .filter(({ status }) => status !== "?")
            .map(({ path }) => path),
        ).size;
  return {
    count,
    failed: count === undefined && changes.isError && !changes.isFetching,
    retry: () => void changes.refetch(),
  };
}

import { skipToken } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef } from "react";
import type { RouteFailure } from "#contracts/environment-connection/environment-route.contract.ts";
import {
  type RepositoryStash,
  RepositoryStashesApi,
  type StashRejected,
  type StashSection,
} from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { undoStack } from "#web/features/notifications/undo-stack.ts";
import { useOperation } from "#web/features/operation-recovery/use-operation.ts";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { useOpenChanges } from "#web/features/working-changes/show-change.ts";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";
import { listenerBus } from "#web/lib/listener-bus.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  type FailureMessages,
} from "#web/platform/query/request-failure.ts";
import {
  type CommandFailure,
  type CommandInput,
  type CommandTarget,
  useCommand,
} from "#web/platform/query/use-command.ts";

export interface StashSelection {
  readonly revision: string;
  readonly section: StashSection;
  readonly paths: readonly string[];
}

export interface StashInput {
  readonly _tag: "Stash";
  readonly oid: string;
}

type StashFailure =
  | RouteFailure<typeof RepositoryStashesApi.apply>
  | RouteFailure<typeof RepositoryStashesApi.save>;

export const stashFailureMessages: FailureMessages<StashFailure> = {
  StashMissing: () => "This stash no longer exists.",
  StashRejected: ({ reason }) => rejectionMessage(reason),
};

export function isStashInput(input: unknown): input is StashInput {
  return (
    typeof input === "object" &&
    input !== null &&
    "_tag" in input &&
    input._tag === "Stash" &&
    "oid" in input &&
    typeof input.oid === "string"
  );
}

export function useStashList(scope: CommandTarget | undefined) {
  const list = useEnvironmentQuery(
    RepositoryStashesApi.list,
    scope === undefined
      ? skipToken
      : { repositoryId: scope.repositoryId, worktreePath: scope.worktreePath },
    { changes: "refs" },
  );
  return list.data?.stashes;
}

export function useStashes() {
  return useStashList(useRepositoryScope()) ?? noStashes;
}

export const savedStashes = listenerBus<string>();

export function useStashApplied(
  target: CommandTarget | undefined,
  onApplied: () => void,
) {
  const { lastOk } = useCommand(RepositoryStashesApi.apply, { target });
  const inTarget =
    lastOk !== undefined && lastOk.input.worktreePath === target?.worktreePath;
  const appliedAt = inTarget ? lastOk.submittedAt : undefined;
  const seen = useRef(appliedAt);
  const applied = useEffectEvent(onApplied);
  useEffect(() => {
    if (appliedAt === undefined || appliedAt === seen.current) return;
    seen.current = appliedAt;
    applied();
  }, [appliedAt]);
}

const noStashes: readonly RepositoryStash[] = [];

export function useStashMenu(onNew: (selection: StashSelection) => void) {
  const stashes = useStashes();
  const commands = useStashCommands();
  const branch = useActiveHead()?.branch;
  return (
    selection: StashSelection | undefined,
    reason: string | undefined,
  ): Action => {
    const enabled = selection !== undefined && commands.writable;
    const store = (into: RepositoryStash) => {
      if (selection !== undefined) void commands.storeInto(selection, into);
    };
    const names = stashes.map(({ name }) => name);
    const repeated = (name: string) =>
      names.indexOf(name) !== names.lastIndexOf(name);
    return submenu({ id: "stash", label: "Stash", group: "operation" }, [
      newStashAction(selection, commands, onNew, reason),
      ...stashesForMenu(stashes, branch).map(
        (stash): Action => ({
          id: `stash.${stash.oid}`,
          label: `Add to ${stash.name}`,
          ...(repeated(stash.name) ? { detail: stash.oid.slice(0, 8) } : {}),
          enabled,
          group: "edit",
          run: () => store(stash),
        }),
      ),
    ]);
  };
}

export function newStashAction(
  selection: StashSelection | undefined,
  { writable }: Pick<StashCommands, "writable">,
  onNew: (selection: StashSelection) => void,
  reason: string | undefined,
): Action {
  return {
    id: "stash.new",
    label: "New stash…",
    enabled: selection !== undefined && writable,
    ...(reason === undefined ? {} : { reason }),
    run: () => {
      if (selection !== undefined) onNew(selection);
    },
  };
}

function stashesForMenu(
  stashes: readonly RepositoryStash[],
  branch: string | undefined,
) {
  return [
    ...stashes.filter((stash) => stash.branch === branch),
    ...stashes.filter((stash) => stash.branch !== branch),
  ];
}

interface DroppedStash {
  readonly oid: string;
  readonly subject: string;
}

const useDroppedStashes = undoStack<DroppedStash>("dropStash");

export type StashCommands = ReturnType<typeof useStashCommands>;

export function useStashCommands() {
  const apply = useCommand(RepositoryStashesApi.apply);
  const drop = useCommand(RepositoryStashesApi.drop);
  const putBack = useCommand(RepositoryStashesApi.restore);
  const save = useCommand(RepositoryStashesApi.save);
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const openChanges = useOpenChanges();
  const head = useActiveHead();
  const scope = useRepositoryScope();
  const { writable = false } = scope ?? {};
  const unresolved =
    (useOperation(scope).data?.unresolvedPaths.length ?? 0) > 0;

  const restore = async (
    input: CommandInput<typeof RepositoryStashesApi.apply>,
    restored: string,
    worktreePath?: string,
  ) => {
    if (apply.running) return;
    statusToast.progress("applyStash", "Applying the stash");
    const result = await apply.run(input, worktreePath);
    const name =
      worktreePath === undefined ? undefined : worktreeName(worktreePath);
    if (result._tag !== "Ok") {
      if (
        name !== undefined &&
        result._tag === "Rejected" &&
        result.failure._tag !== "StashMissing"
      ) {
        const reason =
          result.failure._tag === "RepositoryRejected" &&
          result.failure.reason === "Missing"
            ? `The ${name} worktree is no longer available.`
            : `${name} — ${describeFailure(result, stashFailureMessages)}`;
        errorToast.show("applyStash", reason);
      } else
        errorToast.failure("applyStash", result, {
          ...stashFailureMessages,
          StashRejected: ({ reason }) => rejectionMessage(reason),
        });
      return;
    }
    if (result.value.conflicts === 0)
      statusToast.success("applyStash", restored);
    else
      statusToast.warning(
        "applyStash",
        name === undefined
          ? "Applied with conflicts"
          : `Applied with conflicts in ${name}`,
        undefined,
        openChanges(worktreePath),
      );
  };

  const dropped = useDroppedStashes((stash) => void undoDrop(stash));
  const undoDrop = async (stash: DroppedStash) => {
    const { oid, subject } = stash;
    const restored = await putBack.run({ oid, subject });
    if (restored._tag === "Cancelled") return dropped.offer();
    if (restored._tag !== "Ok") {
      errorToast.show("restoreStash", describeFailure(restored), {
        label: "Retry",
        run: () => void undoDrop(stash),
      });
      return;
    }
    dropped.settle(stash);
  };

  const discard = async ({ oid, name }: RepositoryStash) => {
    if (drop.running) return;
    const result = await drop.run({ oid });
    if (result._tag !== "Ok") {
      errorToast.failure("dropStash", result, stashFailureMessages);
      return;
    }
    const { subject } = result.value;
    dropped.push(
      { oid, subject },
      `Dropped ${name}`,
      ({ stashes }) =>
        stashes === undefined || stashes.every((stash) => stash.oid !== oid),
    );
  };

  const store = async (
    selection: StashSelection,
    into?: RepositoryStash,
    name?: string,
  ): Promise<CommandFailure<typeof RepositoryStashesApi.save> | undefined> => {
    const result = await save.run({
      revision: selection.revision,
      section: selection.section,
      paths: selection.paths,
      into: into?.oid ?? null,
      ...(name === undefined ? {} : { name }),
    });
    if (result._tag !== "Ok") return result;
    savedStashes.emit(result.value.oid);
    statusToast.success(
      "stash",
      into === undefined
        ? `Stashed ${files(selection.paths.length)}`
        : `Added ${files(selection.paths.length)} to ${into.name}`,
    );
    return undefined;
  };

  const storeInto = async (
    selection: StashSelection,
    into: RepositoryStash,
  ) => {
    const failure = await store(selection, into);
    if (failure !== undefined)
      errorToast.failure("stash", failure, stashFailureMessages);
  };

  const actionsFor = (stash: RepositoryStash): readonly Action[] => {
    const branch = head && (head.branch ?? "detached HEAD");
    const onto =
      branch === undefined || branch === stash.branch ? "" : ` to ${branch}`;
    const blocked = apply.running
      ? "Applying…"
      : unresolved
        ? "Resolve conflicts first"
        : undefined;
    const restorable = {
      enabled: writable && blocked === undefined,
      ...(blocked === undefined ? {} : { reason: blocked }),
    };
    const restoreAction = (id: "apply" | "pop", label: string): Action => {
      const run = (restoreIndex: boolean) => () =>
        void restore(
          {
            oid: stash.oid,
            restoreIndex,
            drop: id === "pop",
            ...(head?.branch === undefined ? {} : { onlyOn: head.branch }),
          },
          `${id === "pop" ? "Popped" : "Applied"} ${stash.name}${onto}`,
        );
      return stash.staged
        ? submenu({ id, label, group: "operation" }, [
            {
              id: `${id}.index`,
              label: "Restore staging",
              ...restorable,
              run: run(true),
            },
            {
              id: `${id}.unstaged`,
              label: "Restore as unstaged",
              ...restorable,
              run: run(false),
            },
          ])
        : {
            id,
            label,
            ...restorable,
            group: "operation",
            run: run(false),
          };
    };
    return [
      restoreAction("apply", "Apply"),
      restoreAction("pop", "Pop"),
      {
        id: "drop",
        label: "Drop",
        keys: shortcutKeys("delete"),
        enabled: writable,
        group: "delete",
        run: () => void discard(stash),
      },
    ];
  };

  return {
    writable,
    actionsFor,
    restore,
    store,
    storeInto,
    saving: save.running,
  };
}

export function rejectionMessage(reason: StashRejected["reason"]) {
  switch (reason) {
    case "LocalChanges":
      return "Your changes to some of these files would be overwritten. Commit or stash them first.";
    case "IndexConflict":
      return "Couldn't restore staging here. Try Restore as unstaged.";
    case "DoesNotFit":
      return "These changes overlap what that stash already holds. Nothing was stashed.";
    case "Unborn":
      return "Make a first commit before stashing.";
  }
}

function files(count: number) {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

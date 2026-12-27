import {
  IconCircleFilled,
  IconGitBranch,
  IconSelector,
} from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { Action } from "#web/components/ui/action-menu.tsx";
import {
  MiddleCutName,
  NamePhrase,
} from "#web/components/ui/middle-cut-name.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#web/components/ui/popover.tsx";
import {
  type BranchOperation,
  useBranchOptions,
} from "#web/features/branch-picker/branch-options.tsx";
import {
  PickerList,
  type PickerOption,
} from "#web/features/branch-picker/picker-list.tsx";
import {
  availableCommands,
  type Command,
  commandPrefix,
  type Listed,
  matchingCommands,
  meantCommand,
  readyCommand,
  settledCommands,
  useCommandChanges,
  useCommands,
} from "#web/features/commands/commands.ts";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import {
  useCurrentBranch,
  useOperationInProgress,
} from "#web/features/operation-recovery/use-operation.ts";
import type { RebaseActions } from "#web/features/rebase/rebase-actions.ts";
import { useRefActivation } from "#web/features/refs/ref-activation.ts";
import {
  activeHead,
  headLabel,
  headStartPoint,
  revisionName,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { RepositoryLabel } from "#web/features/repository-catalog/repository-badge.tsx";
import {
  useCommitDates,
  type WatchedHistory,
} from "#web/features/repository-history/use-commit-dates.ts";
import {
  isShortcut,
  shortcutAria,
  shortcutKeys,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { keyLabel } from "#web/lib/keys.ts";
import { cn } from "#web/lib/utils.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

type Operation = "merge" | "rebase" | "compare";

export function BranchPicker({
  history,
  merge,
  rebase,
  compare,
  repositoryName,
  minWidth,
}: {
  readonly history: WatchedHistory | undefined;
  readonly merge: Pick<MergeActions, "actionFor" | "inspect">;
  readonly rebase: Pick<RebaseActions, "actionFor" | "inspect">;
  readonly compare: Pick<CompareActions, "actionFor">;
  readonly repositoryName: string;
  readonly minWidth: string;
}) {
  const [open, setOpen] = useState(false);
  const scope = useRepositoryScope();
  const repositoryRefs = useScopedRepositoryRefs();
  const { refs } = repositoryRefs;
  const activation = useRefActivation(repositoryRefs);
  const dates = useCommitDates(
    history,
    [...(refs?.branches ?? []), ...(refs?.remoteBranches ?? [])].flatMap(
      ({ target }) => (target === undefined ? [] : [target]),
    ),
  );
  const worktreePath = scope?.worktreePath ?? "";
  const head = refs === undefined ? undefined : activeHead(refs, worktreePath);
  const { name: branch, rebasing } = useCurrentBranch();
  const recent = useRecentBranches(worktreePath, branch);
  const current = head === undefined ? "" : (branch ?? headLabel(head));
  const { checkingOut } = activation;
  const busy = checkingOut !== undefined;
  const trigger = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [commands, setCommands] = useState<readonly Command[]>([]);
  const [openedWith, setOpenedWith] = useState("");
  const [opening, setOpening] = useState(0);
  const [operation, setOperation] = useState<Operation>();
  const commandTakesFocus = useRef(false);
  const changeQuery = (next: string) => {
    if (next.startsWith(commandPrefix)) setOperation(undefined);
    setQuery(next);
  };
  const openWith = (next: string, choosing?: Operation) => {
    commandTakesFocus.current = false;
    changeQuery(next);
    setCommands(availableCommands());
    setOpenedWith(next);
    setOpening((before) => before + 1);
    setOperation(choosing);
    setOpen(true);
  };
  const operations: Readonly<Record<Operation, BranchOperation>> = {
    merge: {
      field: `Merge into ${branch}`,
      branch: current,
      inspect: merge.inspect,
      actionFor: (target) =>
        actionNamed("merge.merge", merge.actionFor(target)),
    },
    rebase: {
      field: `Rebase ${branch} onto`,
      branch: current,
      inspect: rebase.inspect,
      actionFor: (target) =>
        actionNamed("rebase.onto", rebase.actionFor(target)),
    },
    compare: {
      field: `Compare ${branch} with`,
      branch: current,
      actionFor: compare.actionFor,
    },
  };
  const inProgress = useOperationInProgress();
  useCommands("branch", () => {
    if (refs === undefined || scope?.writable !== true) return [];
    const checkout: Listed = {
      id: "branch.checkout",
      label: "Switch branch…",
      also: "checkout",
      enabled: true,
      keys: shortcutKeys("switchBranch"),
      run: () => openWith(""),
    };
    if (head?.branch === undefined) return [checkout];
    const choose = (name: Operation): Listed => ({
      id: `branch.${name}`,
      label: `${operations[name].field}…`,
      branch: current,
      enabled: inProgress === undefined,
      ...(inProgress === undefined ? {} : { reason: inProgress }),
      run: () => openWith("", name),
    });
    return [
      checkout,
      choose("merge"),
      choose("rebase"),
      {
        id: "branch.compare",
        label: `${operations.compare.field}…`,
        branch: current,
        enabled: true,
        run: () => openWith("", "compare"),
      },
    ];
  });
  useCommandChanges(open, () => {
    const settled = settledCommands(commands);
    if (settled !== commands) setCommands(settled);
  });
  useShortcut("switchBranch", trigger);
  useShortcut("commands", trigger, () => {
    if (refs !== undefined && !busy) openWith(commandPrefix);
  });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next && !busy) openWith("");
        else setOpen(false);
      }}
    >
      <PopoverTrigger
        aria-busy={busy}
        aria-disabled={busy || undefined}
        aria-keyshortcuts={shortcutAria("switchBranch")}
        aria-label={
          busy
            ? `Switching to ${revisionName(checkingOut)}`
            : `${repositoryName}, branch ${current}${rebasing ? ", rebasing" : ""}`
        }
        className="flex h-10 max-w-[min(25rem,100%-2.5rem)] shrink-[99] items-center gap-2.5 overflow-hidden rounded-control px-2.5 text-left outline-none hover:bg-accent focus-ring disabled:opacity-60 aria-expanded:bg-accent"
        disabled={refs === undefined}
        ref={trigger}
        style={{ minWidth: `min(${minWidth}, 40%)` }}
      >
        <IconGitBranch
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="flex min-w-0 flex-col">
          <span className="flex text-meta leading-4 font-medium text-muted-foreground">
            <RepositoryLabel label={repositoryName} />
          </span>
          <span className="flex h-4 min-w-0 items-baseline gap-1.5 text-body leading-4">
            <MiddleCutName
              className="font-semibold"
              name={busy ? revisionName(checkingOut) : current}
            />
            {rebasing && !busy ? (
              <span className="shrink-0 text-badge text-warning">rebasing</span>
            ) : null}
          </span>
        </span>
        {busy ? (
          <IconCircleFilled
            aria-hidden="true"
            className="size-2 shrink-0 text-warning"
          />
        ) : (
          <IconSelector
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={query.startsWith(commandPrefix) ? "Commands" : "Branches"}
        className="w-max max-w-[90vw] p-1"
        finalFocus={() => !commandTakesFocus.current}
        onKeyDown={({ nativeEvent }) => {
          if (isShortcut("switchBranch", nativeEvent)) {
            if (query.startsWith(commandPrefix)) openWith("");
            else setOpen(false);
          }
          if (isShortcut("commands", nativeEvent)) openWith(commandPrefix);
        }}
      >
        {refs === undefined ? null : (
          <PickerContent
            activation={activation}
            commands={commands}
            dates={dates}
            onClose={() => setOpen(false)}
            onCommand={(chosen) => {
              const { command, refreshed } = readyCommand(chosen);
              if (command === undefined) {
                setCommands(refreshed);
                return;
              }
              commandTakesFocus.current = command.takesFocus !== false;
              setOpen(false);
              command.run();
            }}
            narrow={openedWith === commandPrefix}
            key={opening}
            onQuery={changeQuery}
            operation={
              operation === undefined ? undefined : operations[operation]
            }
            recent={recent}
            query={query}
            refs={refs}
            start={headStartPoint(head)}
            worktreePath={worktreePath}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

const recentLimit = 6;

const RecentBranches = z.array(z.string()).max(recentLimit).readonly();

function decodeRecent(saved: unknown) {
  return RecentBranches.safeParse(saved).data ?? [];
}

function useRecentBranches(worktreePath: string, branch: string | undefined) {
  const store = useStoredStore(
    `rebase:recent-branches:v1:${worktreePath}`,
    decodeRecent,
  );
  const recent = useStore(store);
  useEffect(() => {
    if (branch === undefined || worktreePath === "") return;
    const last = store.getSnapshot();
    if (last[0] !== branch)
      store.set(
        [branch, ...last.filter((name) => name !== branch)].slice(
          0,
          recentLimit,
        ),
      );
  }, [store, branch, worktreePath]);
  return recent;
}

function PickerContent({
  commands,
  narrow,
  onCommand,
  onQuery,
  ...branches
}: Parameters<typeof useBranchOptions>[0] & {
  readonly commands: readonly Command[];
  readonly narrow: boolean;
  readonly onCommand: (command: Command) => void;
  readonly onQuery: (query: string) => void;
}) {
  const { query } = branches;
  const { longestName, matched, ...listed } = useBranchOptions(branches);
  const commandOption = (command: Command, apart: boolean): PickerOption => ({
    id: command.id,
    apart,
    disabled: !command.enabled,
    content: <CommandLabel command={command} />,
    run: () => onCommand(command),
  });
  const matching = matchingCommands(commands, query);
  const instead =
    matched || branches.operation !== undefined || query.trim().length < 3
      ? []
      : matchingCommands(commands, `${commandPrefix}${query}`)
          .filter(({ danger, enabled }) => enabled && !danger)
          .slice(0, 5);
  const words = query.slice(commandPrefix.length).trim();
  const shown = !query.startsWith(commandPrefix)
    ? {
        ...listed,
        options: [
          ...listed.options,
          ...instead.map((command, index) =>
            commandOption(command, index === 0 && listed.options.length > 0),
          ),
        ],
      }
    : {
        label: "Commands",
        start: meantCommand(matching, query),
        notes: matching.length === 0 ? ["No matching commands"] : [],
        field: "Run a command",
        options: matching.map((command, index) =>
          commandOption(
            command,
            index > 0 &&
              words === "" &&
              matching[index - 1]?.group !== command.group,
          ),
        ),
      };
  return (
    <PickerList
      key={String(branches.operation === undefined)}
      {...shown}
      onQuery={onQuery}
      query={query}
      width={narrow ? "31.5rem" : `clamp(26rem, ${longestName}ch, 40rem)`}
    />
  );
}

function actionNamed(id: string, action: Action | undefined) {
  return action?.id === id || action?.enabled === false
    ? action
    : action?.submenu?.actions.find((choice) => choice.id === id);
}

function CommandLabel({ command }: { readonly command: Command }) {
  const [key] = command.keys ?? [];
  const { branch, code = "", label } = command;
  const at = code === "" ? label.length : label.indexOf(code);
  const detail = command.detail ?? (key && keyLabel(key));
  const side = !command.enabled ? (
    command.reason
  ) : command.moved ? (
    <>
      Just changed
      {command.detail === undefined ? null : <> · {command.detail}</>}
    </>
  ) : (
    detail
  );
  return (
    <>
      <span
        className={cn(
          "truncate pl-5.5",
          command.detail !== undefined && command.enabled
            ? "max-w-3/5 shrink-0"
            : "min-w-0 flex-1",
          command.enabled &&
            (command.danger ? "text-destructive" : "text-foreground"),
        )}
      >
        {branch === undefined ? (
          <>
            {label.slice(0, at)}
            {code === "" ? null : (
              <span className="font-mono text-meta leading-none">{code}</span>
            )}
            {label.slice(at + code.length)}
          </>
        ) : (
          <NamePhrase phrase={label} name={branch} />
        )}
      </span>
      {side === undefined ? null : (
        <span
          className={cn(
            "text-right text-meta wrap-anywhere text-muted-foreground",
            command.detail !== undefined && command.enabled
              ? "min-w-0 flex-1"
              : "max-w-2/5 shrink-0",
          )}
        >
          {side}
        </span>
      )}
    </>
  );
}

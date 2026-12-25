import { useEffect, useEffectEvent } from "react";
import type { Action } from "#web/components/ui/action-menu.tsx";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";

export const commandPrefix = ">";

const commandGroups = [
  "commit",
  "operation",
  "stage",
  "stash",
  "sync",
  "branch",
  "view",
  "project",
] as const;

export type CommandGroup = (typeof commandGroups)[number];

export interface Command extends Omit<Action, "group"> {
  readonly group: CommandGroup;
  readonly also?: string;
  readonly branch?: string;
  readonly code?: string;
  readonly related?: string;
  readonly target?: string | undefined;
  readonly moved?: boolean;
  readonly typedWords?: number;
  readonly searched?: boolean;
}

export type Listed = Action &
  Pick<
    Command,
    | "also"
    | "branch"
    | "code"
    | "related"
    | "searched"
    | "target"
    | "typedWords"
  >;

interface CommandSource {
  readonly list: () => readonly Command[];
  readonly last: boolean;
}

const sources = new Set<CommandSource>();
const watchers = new Set<() => void>();

export function useCommands(
  group: CommandGroup,
  list: () => readonly Listed[],
  { last = false } = {},
) {
  const offered = usePanelFeature()?.current !== false;
  const latest = useEffectEvent(() =>
    offered ? list().map((action): Command => ({ ...action, group })) : [],
  );
  useEffect(() => {
    const source = { list: () => latest(), last };
    sources.add(source);
    return () => {
      sources.delete(source);
    };
  }, [last]);
  useEffect(() => {
    for (const changed of watchers) changed();
  });
}

export function useCommandChanges(open: boolean, onChange: () => void) {
  const changed = useEffectEvent(onChange);
  useEffect(() => {
    if (!open) return;
    const watcher = () => changed();
    watchers.add(watcher);
    return () => {
      watchers.delete(watcher);
    };
  }, [open]);
}

export function availableCommands(): readonly Command[] {
  const commands = new Map<string, Command>();
  const ordered = [...sources].sort(
    (left, right) => Number(left.last) - Number(right.last),
  );
  for (const source of ordered)
    for (const command of source.list()) commands.set(command.id, command);
  const rank = ({ danger, enabled, group }: Command) =>
    commandGroups.indexOf(group) +
    (danger ? 0.5 : 0) +
    (enabled ? 0 : commandGroups.length);
  return [...commands.values()].sort((left, right) => rank(left) - rank(right));
}

export function settledCommands(shown: readonly Command[]) {
  if (shown.every(({ enabled }) => enabled)) return shown;
  const available = new Map(availableCommands().map((now) => [now.id, now]));
  const settled = (command: Command) => {
    const now = command.enabled ? undefined : available.get(command.id);
    return now?.enabled && now.label === command.label
      ? { ...now, target: command.target }
      : command;
  };
  const next = shown.map(settled);
  return next.some((command, index) => command !== shown[index]) ? next : shown;
}

export function readyCommand(chosen: Command) {
  const available = availableCommands();
  const command = available.find(({ id }) => id === chosen.id);
  const moved = command?.target !== chosen.target;
  if (command?.enabled && command.label === chosen.label && !moved)
    return { command };
  return {
    refreshed: available.map((listed) =>
      moved && listed === command ? { ...listed, moved } : listed,
    ),
  };
}

export function meantCommand(commands: readonly Command[], query: string) {
  const typed = query
    .slice(commandPrefix.length)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (typed === "") return -1;
  const meant = commands.filter(
    ({ also = "", danger, enabled, label, typedWords = danger ? 1 : 0 }) =>
      enabled &&
      [label, ...also.split(" ").filter(Boolean)].some(
        (name) =>
          name.toLowerCase().startsWith(typed) &&
          typed.length >= name.split(" ").slice(0, typedWords).join(" ").length,
      ),
  );
  const [first] = meant;
  if (
    first === undefined ||
    (first.label.toLowerCase() !== typed &&
      meant.length > 1 &&
      meant.some(({ group }) => group !== "view" && group !== "project"))
  )
    return -1;
  return commands.indexOf(first);
}

export function matchingCommands(commands: readonly Command[], query: string) {
  const words = query
    .slice(commandPrefix.length)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0)
    return commands.filter(
      ({ enabled, group, searched }) =>
        enabled && group !== "project" && searched !== true,
    );
  const starts = ({ label }: Command) =>
    label.toLowerCase().startsWith(words.join(" "));
  return commands
    .filter(({ also = "", label, related = "" }) =>
      words.every((word) =>
        `${label} ${also} ${related}`.toLowerCase().includes(word),
      ),
    )
    .sort((left, right) => Number(starts(right)) - Number(starts(left)));
}

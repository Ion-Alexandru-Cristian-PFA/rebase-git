import { type RefObject, useEffect, useEffectEvent } from "react";
import {
  SettingsPage,
  SettingsSection,
} from "#web/components/ui/settings-layout.tsx";
import {
  type CommandGroup,
  useCommands,
} from "#web/features/commands/commands.ts";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { ariaKeys, isPressed, keyLabel } from "#web/lib/keys.ts";

type Keys = readonly [string, ...string[]];

interface Shortcut {
  readonly name: string;
  readonly keys: Keys;
  readonly shown?: string;
  readonly newUi?: true;
  readonly whileTyping?: true;
  readonly command?: {
    readonly group: CommandGroup;
    readonly label?: string;
    readonly also?: string;
    readonly takesFocus?: false;
    readonly last?: true;
  };
}

const everywhere = {
  changes: {
    name: "Go to changes",
    keys: ["Mod+E"],
    whileTyping: true,
    command: { group: "view", label: "Go to changes", also: "changes" },
  },
  commits: {
    name: "Go to commits",
    keys: ["Mod+G"],
    newUi: true,
    whileTyping: true,
    command: { group: "view", label: "Go to commits", also: "commits history" },
  },
  switchBranch: {
    name: "Checkout branch",
    keys: ["Mod+K"],
    newUi: true,
    whileTyping: true,
  },
  commands: {
    name: "Run a command",
    keys: ["Mod+Shift+P"],
    newUi: true,
    whileTyping: true,
  },
  branches: {
    name: "Toggle branches",
    keys: ["Mod+B"],
    newUi: true,
    whileTyping: true,
    command: {
      group: "view",
      also: "branches sidebar",
      takesFocus: false,
    },
  },
  search: {
    name: "Search history",
    keys: ["Mod+F", "Mod+Shift+F"],
    shown: "Mod+Shift+F",
    whileTyping: true,
    command: { group: "view", label: "Search history" },
  },
  sync: {
    name: "Sync",
    keys: ["Mod+Shift+S"],
    newUi: true,
    whileTyping: true,
  },
  project: {
    name: "Switch project",
    keys: [
      "Mod+Alt+1",
      "Mod+Alt+2",
      "Mod+Alt+3",
      "Mod+Alt+4",
      "Mod+Alt+5",
      "Mod+Alt+6",
      "Mod+Alt+7",
      "Mod+Alt+8",
      "Mod+Alt+9",
    ],
    shown: "Mod+Alt+1–9",
  },
  openProject: {
    name: "Open project",
    keys: ["Mod+O"],
    whileTyping: true,
    command: { group: "view", label: "Open project" },
  },
  settings: {
    name: "Settings",
    keys: ["Mod+,"],
    whileTyping: true,
    command: {
      group: "view",
      label: "Open settings",
      also: "settings preferences options",
    },
  },
} satisfies Record<string, Shortcut>;

const terminal = {
  terminal: {
    name: "Toggle terminal",
    keys: ["Ctrl+Backquote"],
    command: { group: "view", also: "terminal" },
  },
  newTerminal: {
    name: "New terminal",
    keys: ["Ctrl+Shift+Backquote"],
    command: { group: "view", label: "New terminal" },
  },
  copyTerminal: { name: "Copy", keys: ["Ctrl+Shift+C"] },
  largerText: { name: "Larger text", keys: ["Mod+=", "Mod+Plus"] },
  smallerText: { name: "Smaller text", keys: ["Mod+-"] },
  resetText: { name: "Reset text size", keys: ["Mod+0"] },
} satisfies Record<string, Shortcut>;

const plan = {
  pick: { name: "Pick", keys: ["P"] },
  reword: { name: "Reword", keys: ["R"] },
  edit: { name: "Edit", keys: ["E"] },
  squash: { name: "Squash", keys: ["S"] },
  fixup: { name: "Fixup", keys: ["F"] },
  drop: { name: "Drop", keys: ["D"] },
  moveUp: { name: "Move up", keys: ["Alt+ArrowUp"] },
  moveDown: { name: "Move down", keys: ["Alt+ArrowDown"] },
  startPlan: { name: "Start rebase", keys: ["Mod+Enter", "Ctrl+Enter"] },
  undoPlan: { name: "Undo", keys: ["Mod+Z"] },
  redoPlan: { name: "Redo", keys: ["Mod+Shift+Z"] },
} satisfies Record<string, Shortcut>;

const lists = {
  openMenu: { name: "Open menu", keys: ["Shift+F10"] },
  selectAll: { name: "Select all", keys: ["Mod+A"] },
  selectDown: { name: "Extend down", keys: ["Shift+ArrowDown"] },
  selectUp: { name: "Extend up", keys: ["Shift+ArrowUp"] },
  focusDown: { name: "Move focus down", keys: ["Mod+ArrowDown"] },
  focusUp: { name: "Move focus up", keys: ["Mod+ArrowUp"] },
  toggleSelected: { name: "Toggle selection", keys: ["Ctrl+ "] },
} satisfies Record<string, Shortcut>;

const changes = {
  submit: {
    name: "Stage, commit or continue",
    keys: ["Mod+Enter", "Ctrl+Enter"],
    command: { group: "commit" },
  },
  commitAndPush: {
    name: "Commit and push",
    keys: ["Mod+Shift+Enter", "Ctrl+Shift+Enter"],
    newUi: true,
    command: { group: "commit", last: true },
  },
  stage: { name: "Stage or unstage", keys: [" "] },
  discard: { name: "Discard", keys: ["Delete", "Backspace"] },
} satisfies Record<string, Shortcut>;

const recovery = {
  undo: {
    name: "Undo",
    keys: ["Mod+Z"],
  },
} satisfies Record<string, Shortcut>;

const conflicts = {
  keepCurrent: { name: "Keep upper", keys: ["1"] },
  keepIncoming: { name: "Keep lower", keys: ["2"] },
  keepBoth: { name: "Keep both", keys: ["3"] },
  undoConflict: { name: "Undo", keys: ["Mod+Z"] },
} satisfies Record<string, Shortcut>;

const diffs = {
  find: { name: "Find in file", keys: ["Mod+F"] },
  next: { name: "Next hunk or conflict", keys: ["Alt+ArrowDown"] },
  previous: { name: "Previous hunk or conflict", keys: ["Alt+ArrowUp"] },
  showGap: { name: "Expand gap by 10 lines", keys: ["Enter"] },
  showWholeGap: { name: "Expand whole gap", keys: ["Shift+Enter"] },
  selectLine: { name: "Select changed line", keys: ["ArrowUp", "ArrowDown"] },
  switchSide: {
    name: "Switch side",
    keys: ["ArrowLeft", "ArrowRight"],
  },
} satisfies Record<string, Shortcut>;

const commits = {
  details: {
    name: "Toggle details",
    keys: ["Mod+Alt+B"],
    newUi: true,
    whileTyping: true,
    command: { group: "view", also: "details", takesFocus: false },
  },
  expand: {
    name: "Expand details",
    keys: ["Mod+Shift+E"],
    newUi: true,
    whileTyping: true,
    command: { group: "view", also: "expand details graph", takesFocus: false },
  },
  nextResult: { name: "Next search result", keys: ["Enter"] },
  previousResult: { name: "Previous search result", keys: ["Shift+Enter"] },
  openDetails: { name: "Open details", keys: ["Enter"] },
  selectCommit: { name: "Select commit", keys: [" "] },
  copySha: { name: "Copy SHA", keys: ["Mod+C"] },
  unfoldMerge: { name: "Unfold merge", keys: ["ArrowRight"] },
  foldMerge: { name: "Fold merge", keys: ["ArrowLeft"] },
  followDown: {
    name: "Go to parent",
    keys: ["Alt+Shift+ArrowDown"],
  },
  followUp: {
    name: "Go to child",
    keys: ["Alt+Shift+ArrowUp"],
  },
} satisfies Record<string, Shortcut>;

const branches = {
  checkout: { name: "Checkout", keys: ["Enter"] },
  toggleHistory: { name: "Toggle in graph", keys: [" "] },
  copyName: { name: "Copy name", keys: ["Mod+C"] },
  rename: { name: "Rename", keys: ["F2"] },
  delete: { name: "Delete", keys: ["Delete", "Backspace"] },
} satisfies Record<string, Shortcut>;

const groups: readonly (readonly [string, Record<string, Shortcut>])[] = [
  ["Workspace", { ...everywhere, ...recovery }],
  ["Changes", changes],
  ["Conflicts", conflicts],
  ["Diffs", diffs],
  ["Commits", commits],
  ["Branches", branches],
  ["Rebase plan", plan],
  ["Lists", lists],
  ["Terminal", terminal],
];

type GlobalShortcut =
  | keyof typeof everywhere
  | "terminal"
  | "newTerminal"
  | "commitAndPush"
  | "details"
  | "expand"
  | "submit";

export type ShortcutName =
  | keyof typeof everywhere
  | keyof typeof terminal
  | keyof typeof plan
  | keyof typeof lists
  | keyof typeof changes
  | keyof typeof recovery
  | keyof typeof conflicts
  | keyof typeof diffs
  | keyof typeof commits
  | keyof typeof branches;

const shortcuts: Readonly<Record<ShortcutName, Shortcut>> = {
  ...everywhere,
  ...terminal,
  ...plan,
  ...lists,
  ...changes,
  ...recovery,
  ...conflicts,
  ...diffs,
  ...commits,
  ...branches,
};

export function shortcutKeys(name: ShortcutName): Keys {
  return shortcuts[name].keys;
}

export function shortcutLabel(name: ShortcutName) {
  return keyLabel(shortcuts[name].keys[0]);
}

export function shortcutAria(name: ShortcutName) {
  return ariaKeys(shortcuts[name].keys);
}

export function isShortcut(
  name: ShortcutName,
  event: Parameters<typeof isPressed>[1],
) {
  return shortcuts[name].keys.some((keys) => isPressed(keys, event));
}

export function useShortcut(
  name: GlobalShortcut,
  control: RefObject<HTMLElement | null>,
  run: (index: number, event?: KeyboardEvent) => void = () =>
    control.current?.click(),
  label: string | undefined = shortcuts[name].command?.label,
) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const index = shortcuts[name].keys.findIndex((keys) =>
      isPressed(keys, event),
    );
    if (index < 0 || event.isComposing) return;
    if (name in everywhere && isInPopup(event.target)) event.preventDefault();
    if (!isReachable(control.current) || isTaken(name, event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) run(index, event);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
  const { command, keys, shown } = shortcuts[name];
  useCommands(
    command?.group ?? "view",
    () => {
      const button = control.current;
      if (command === undefined || button === null || !isReachable(button))
        return [];
      if (
        label === undefined &&
        (button.getAttribute("aria-keyshortcuts") !== ariaKeys(keys) ||
          button.matches(":disabled, [aria-disabled=true]"))
      )
        return [];
      return [
        {
          id: name,
          label: label ?? button.textContent ?? shortcuts[name].name,
          ...(command.also === undefined ? {} : { also: command.also }),
          ...(command.takesFocus === undefined
            ? {}
            : { takesFocus: command.takesFocus }),
          enabled: true,
          keys: keys.toSorted(
            (left, right) => Number(right === shown) - Number(left === shown),
          ),
          target: button.dataset.commandTarget,
          run: () => run(0),
        },
      ];
    },
    { last: command?.last },
  );
}

export function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest(
        "input:not([type=checkbox], [type=radio]), textarea, select",
      ) !== null)
  );
}

export function isReachable(control: HTMLElement | null) {
  return (
    control?.checkVisibility({ visibilityProperty: true }) === true &&
    control.closest("[inert], [aria-hidden=true]") === null
  );
}

export function findableDiff(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const found = target
    .closest("[data-diff-pane]")
    ?.querySelector<HTMLElement>("[data-findable]");
  return found && isReachable(found) ? found : null;
}

function isTaken(name: GlobalShortcut, event: KeyboardEvent) {
  const { target } = event;
  if (
    name === "search" &&
    isShortcut("find", event) &&
    findableDiff(target) !== null
  )
    return true;
  if (isInPopup(target)) return name !== "commits" || !isInQuestion(target);
  if (name in terminal || !(target instanceof Element)) return false;
  if (name === "submit" && target.closest("[role=tree]")) return true;
  return (
    target.closest("[data-terminal-pane]") !== null ||
    (name !== "commitAndPush" &&
      !shortcuts[name].whileTyping &&
      isTyping(target))
  );
}

export function isInPopup(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest("[role=dialog], [role=alertdialog], [role=menu]") !== null
  );
}

function isInQuestion(target: EventTarget | null) {
  return target instanceof Element && target.closest(openQuestion) !== null;
}

export const openQuestion = "[data-notification] [role=alertdialog]";

export function ShortcutSettings() {
  const newUi = useNewUi();
  return (
    <SettingsPage title="Shortcuts">
      {groups.map(([title, group]) => (
        <SettingsSection key={title} title={title}>
          {Object.values(group)
            .filter((shortcut) => newUi || !shortcut.newUi)
            .map(({ name, keys, shown }) => (
              <div
                className="grid min-h-8 grid-cols-[min(45%,16rem)_1fr] items-center gap-4 border-border/50 px-3 py-1 text-body font-medium sm:px-4"
                key={name}
              >
                <span className="min-w-0">{name}</span>
                <kbd className="font-sans font-normal text-muted-foreground">
                  {(shown === undefined
                    ? keys.filter(
                        (key, index) => index === 0 || !key.includes("+"),
                      )
                    : [shown]
                  )
                    .map(keyLabel)
                    .join(" or ")}
                </kbd>
              </div>
            ))}
        </SettingsSection>
      ))}
    </SettingsPage>
  );
}

import { type RefObject, useEffect, useEffectEvent } from "react";
import {
  SettingsPage,
  SettingsSection,
} from "#web/components/ui/settings-layout.tsx";
import { useNewUi } from "#web/features/new-ui/new-ui.tsx";
import { ariaKeys, isPressed, keyLabel } from "#web/lib/keys.ts";
import { cn } from "#web/lib/utils.ts";

type Keys = readonly [string, ...string[]];

interface Shortcut {
  readonly name: string;
  readonly keys: Keys;
  readonly shown?: string;
  readonly newUi?: true;
  readonly whileTyping?: true;
}

const everywhere = {
  changes: { name: "Changes", keys: ["Mod+E"] },
  commits: { name: "Commits", keys: ["Mod+G"], newUi: true },
  switchBranch: { name: "Switch branch", keys: ["Mod+K"], newUi: true },
  branches: { name: "Show or hide branches", keys: ["Mod+B"], newUi: true },
  search: { name: "Search history", keys: ["Mod+F"], whileTyping: true },
  sync: {
    name: "Fetch, pull, push or publish",
    keys: ["Mod+Shift+S"],
    newUi: true,
  },
  project: {
    name: "Open project 1 to 9",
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
} satisfies Record<string, Shortcut>;

const terminal = {
  terminal: { name: "Show or hide terminal", keys: ["Ctrl+Backquote"] },
  newTerminal: { name: "New terminal", keys: ["Ctrl+Shift+Backquote"] },
  copyTerminal: { name: "Copy", keys: ["Ctrl+Shift+C"] },
  largerText: { name: "Larger text", keys: ["Mod+=", "Mod+Plus"] },
  smallerText: { name: "Smaller text", keys: ["Mod+-"] },
  resetText: { name: "Default text size", keys: ["Mod+0"] },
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
} satisfies Record<string, Shortcut>;

const lists = {
  openMenu: { name: "Open menu", keys: ["Shift+F10"] },
  selectAll: { name: "Select all", keys: ["Mod+A"] },
  selectDown: { name: "Extend selection down", keys: ["Shift+ArrowDown"] },
  selectUp: { name: "Extend selection up", keys: ["Shift+ArrowUp"] },
} satisfies Record<string, Shortcut>;

const changes = {
  submit: { name: "Commit or save", keys: ["Mod+Enter", "Ctrl+Enter"] },
  stage: { name: "Stage or unstage", keys: [" "] },
  discard: { name: "Discard", keys: ["Delete", "Backspace"] },
  undo: { name: "Undo a discard or conflict choice", keys: ["Mod+Z"] },
  next: { name: "Next hunk or conflict", keys: ["Alt+ArrowDown"] },
  previous: { name: "Previous hunk or conflict", keys: ["Alt+ArrowUp"] },
} satisfies Record<string, Shortcut>;

const commits = {
  openDetails: { name: "Open details", keys: ["Enter"] },
  selectCommit: { name: "Select commit", keys: [" "] },
  copySha: { name: "Copy SHA", keys: ["Mod+C"] },
} satisfies Record<string, Shortcut>;

const branches = {
  checkout: { name: "Checkout", keys: ["Enter"] },
  toggleHistory: { name: "Add to or remove from history", keys: [" "] },
  copyName: { name: "Copy name", keys: ["Mod+C"] },
  rename: { name: "Rename", keys: ["F2"] },
  delete: { name: "Delete", keys: ["Delete", "Backspace"] },
} satisfies Record<string, Shortcut>;

const groups: readonly (readonly [string, Record<string, Shortcut>])[] = [
  ["Everywhere", everywhere],
  ["Changes", changes],
  ["Commits", commits],
  ["Branches", branches],
  ["Rebase plan", plan],
  ["Lists", lists],
  ["Terminal", terminal],
];

type GlobalShortcut = keyof typeof everywhere | "terminal" | "newTerminal";

export type ShortcutName =
  | keyof typeof everywhere
  | keyof typeof terminal
  | keyof typeof plan
  | keyof typeof lists
  | keyof typeof changes
  | keyof typeof commits
  | keyof typeof branches;

const shortcuts: Readonly<Record<ShortcutName, Shortcut>> = {
  ...everywhere,
  ...terminal,
  ...plan,
  ...lists,
  ...changes,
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
  run: (index: number) => void = () => control.current?.click(),
) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const index = shortcuts[name].keys.findIndex((keys) =>
      isPressed(keys, event),
    );
    if (
      index < 0 ||
      event.isComposing ||
      !isReachable(control.current) ||
      isTaken(name, event.target)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) run(index);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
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

function isReachable(control: HTMLElement | null) {
  return (
    control?.checkVisibility({ visibilityProperty: true }) === true &&
    control.closest("[inert], [aria-hidden=true]") === null
  );
}

function isTaken(name: GlobalShortcut, target: EventTarget | null) {
  if (isInPopup(target)) return true;
  if (name in terminal || !(target instanceof Element)) return false;
  return (
    target.closest("[data-terminal-pane]") !== null ||
    (!shortcuts[name].whileTyping && isTyping(target))
  );
}

export function isInPopup(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest("[role=dialog], [role=alertdialog], [role=menu]") !== null
  );
}

export function ShortcutKeys({
  name,
  className,
}: {
  readonly name: ShortcutName;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "shrink-0 text-meta font-normal whitespace-nowrap opacity-60",
        className,
      )}
    >
      {shortcutLabel(name)}
    </span>
  );
}

export function ShortcutSettings() {
  const newUi = useNewUi();
  return (
    <SettingsPage title="Shortcuts">
      {groups.map(([title, group]) => (
        <SettingsSection key={title} title={title}>
          {Object.values(group)
            .filter((shortcut) => newUi || !shortcut.newUi)
            .map(({ name, keys, shown = keys[0] }) => (
              <div
                className="flex min-h-9 items-center justify-between gap-4 px-3 py-1.5 text-control sm:px-4"
                key={name}
              >
                <span className="min-w-0">{name}</span>
                <kbd className="shrink-0 font-sans text-body text-muted-foreground">
                  {keyLabel(shown)}
                </kbd>
              </div>
            ))}
        </SettingsSection>
      ))}
    </SettingsPage>
  );
}

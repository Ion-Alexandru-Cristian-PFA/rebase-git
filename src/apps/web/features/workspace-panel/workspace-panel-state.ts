import {
  isSingleKind,
  type WorkspacePanelKind,
  workspacePanelDefinitions,
  workspacePanelKinds,
} from "#web/features/workspace-panel/workspace-panel-definitions.ts";
import type {
  WorkspacePanelAction,
  WorkspacePanelState,
  WorkspacePanelTab,
} from "#web/features/workspace-panel/workspace-panel-model.ts";

export const initialWorkspacePanelState: WorkspacePanelState = {
  tabs: [],
  active: null,
  open: false,
};

export function isWorkspacePanelKind(
  value: unknown,
): value is WorkspacePanelKind {
  return workspacePanelKinds.some((kind) => kind === value);
}

export function tabKind(tab: WorkspacePanelTab): WorkspacePanelKind {
  const separator = tab.indexOf(":");
  const kind = separator < 0 ? tab : tab.slice(0, separator);
  if (!isWorkspacePanelKind(kind))
    throw new Error(`Unknown workspace panel tab ${tab}.`);
  return kind;
}

export function instanceTab(
  kind: WorkspacePanelKind,
  input: unknown,
): WorkspacePanelTab | undefined {
  const instance = workspacePanelDefinitions[kind].instance?.(input);
  return instance === undefined ? undefined : `${kind}:${instance.key}`;
}

export function isPanelTab(tab: string, input: unknown) {
  const separator = tab.indexOf(":");
  const kind = separator < 0 ? tab : tab.slice(0, separator);
  if (!isWorkspacePanelKind(kind)) return false;
  return isSingleKind(kind) ? separator < 0 : instanceTab(kind, input) === tab;
}

function openTab(
  state: WorkspacePanelState,
  tab: WorkspacePanelTab,
): WorkspacePanelState {
  if (state.open && state.active === tab) {
    return state;
  }
  return {
    ...state,
    open: true,
    active: tab,
    tabs: state.tabs.includes(tab) ? state.tabs : [...state.tabs, tab],
  };
}

function closeTab(
  state: WorkspacePanelState,
  tab: WorkspacePanelTab,
): WorkspacePanelState {
  const index = state.tabs.indexOf(tab);
  if (index < 0) {
    return state;
  }
  const tabs = state.tabs.filter((candidate) => candidate !== tab);
  const inputs = { ...state.inputs };
  delete inputs[tab];
  const active =
    state.active === tab
      ? (tabs[index] ?? tabs[index - 1] ?? null)
      : state.active;
  return {
    ...state,
    tabs,
    inputs,
    active,
  };
}

export function commitTabs({ tabs }: WorkspacePanelState) {
  const inPlaceOfCommit = tabs.includes("stash");
  return tabs.filter(
    (tab) => tab !== "changes" && !(tab === "commit" && inPlaceOfCommit),
  );
}

export type ScreenName = "changes" | "commits";

export function screenOf({ active, open }: WorkspacePanelState): ScreenName {
  return open && active === "changes" ? "changes" : "commits";
}

export function showsDetails(state: WorkspacePanelState) {
  return state.open && state.active !== null && screenOf(state) === "commits";
}

export function stayOnScreen(
  previous: WorkspacePanelState,
  next: WorkspacePanelState,
): WorkspacePanelState {
  if (next.active === "commit" && next.tabs.includes("stash"))
    return closeTab(next, "stash");
  if (
    previous.active === "stash" &&
    !next.tabs.includes("stash") &&
    next.tabs.includes("commit")
  )
    return { ...next, active: next.active && "commit" };
  if (
    next.tabs.length >= previous.tabs.length ||
    previous.active === "changes" ||
    next.active !== "changes"
  )
    return next;
  const closed = commitTabs(previous).indexOf(previous.active ?? "");
  const remaining = commitTabs(next);
  const active = remaining[closed] ?? remaining[closed - 1] ?? null;
  return { ...next, active, open: active !== null };
}

function setInput(
  state: WorkspacePanelState,
  tab: WorkspacePanelTab,
  input: unknown,
): WorkspacePanelState {
  return state.inputs?.[tab] === input
    ? state
    : { ...state, inputs: { ...state.inputs, [tab]: input } };
}

function replaceTab(
  state: WorkspacePanelState,
  previous: WorkspacePanelTab,
  next: WorkspacePanelTab,
  input: unknown,
): WorkspacePanelState {
  if (previous === next || !state.tabs.includes(previous)) return state;
  if (state.tabs.includes(next))
    return openTab(closeTab(state, previous), next);
  const inputs = { ...state.inputs, [next]: input };
  delete inputs[previous];
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab === previous ? next : tab)),
    inputs,
    active: state.active === previous ? next : state.active,
  };
}

export function reduceWorkspacePanel(
  state: WorkspacePanelState,
  action: WorkspacePanelAction,
): WorkspacePanelState {
  switch (action.type) {
    case "input":
      return setInput(state, action.kind, action.input);
    case "expand":
      return { ...state, expanded: action.expanded };
    case "open": {
      if (isSingleKind(action.kind))
        return openTab(
          action.input === undefined
            ? state
            : setInput(state, action.kind, action.input),
          action.kind,
        );
      const tab = instanceTab(action.kind, action.input);
      if (tab === undefined) return state;
      return openTab(setInput(state, tab, action.input), tab);
    }
    case "replace": {
      const previous = instanceTab(action.kind, action.previous);
      const next = instanceTab(action.kind, action.input);
      return previous === undefined || next === undefined
        ? state
        : replaceTab(state, previous, next, action.input);
    }
    case "select":
      return state.tabs.includes(action.tab)
        ? openTab(state, action.tab)
        : state;
    case "close":
      return closeTab(state, action.tab);
    case "visibility":
      return state.open === action.open
        ? state
        : { ...state, open: action.open };
  }
}

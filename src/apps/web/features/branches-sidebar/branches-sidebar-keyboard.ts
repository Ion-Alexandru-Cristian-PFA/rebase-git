import type { KeyboardEvent } from "react";
import {
  type BranchesSidebarRow,
  type BranchesSidebarExpandableRow as ExpandableRow,
  stepRow,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import { isShortcut } from "#web/features/shortcuts/shortcuts.tsx";
import { isPressed } from "#web/lib/keys.ts";

export function isTreeKey(event: KeyboardEvent<HTMLElement>) {
  const { currentTarget: tree, target } = event;
  if (target === tree) return true;
  if (
    !(target instanceof HTMLElement) ||
    !tree.contains(target) ||
    target.tabIndex >= 0
  )
    return false;
  const presses = event.key === "Enter" || event.key === " ";
  return !presses || !target.matches("button:not([role=treeitem])");
}

export function treeKeyAction(
  event: KeyboardEvent<HTMLElement>,
  actions: {
    readonly activate: (row: BranchesSidebarRow) => void;
    readonly activeRow: BranchesSidebarRow | undefined;
    readonly clearQuery: () => void;
    readonly copy: (row: Extract<BranchesSidebarRow, { kind: "ref" }>) => void;
    readonly extend: (step: 1 | -1) => void;
    readonly moveFocus: (step: 1 | -1) => void;
    readonly toggle: (
      row: Extract<BranchesSidebarRow, { kind: "ref" }>,
    ) => void;
    readonly pageSize: number;
    readonly search: () => void;
    readonly selectSection: () => void;
    readonly collapse: (row: ExpandableRow) => void;
    readonly expand: (row: ExpandableRow) => void;
    readonly hasQuery: boolean;
    readonly rows: readonly BranchesSidebarRow[];
    readonly setActive: (rowId: string | undefined) => void;
  },
): boolean {
  const { activeRow, rows } = actions;
  const { key } = event;
  const modified = event.ctrlKey || event.metaKey;
  if (isShortcut("selectAll", event)) {
    actions.selectSection();
    return true;
  }
  if (isShortcut("copyName", event) && activeRow?.kind === "ref") {
    actions.copy(activeRow);
    return true;
  }
  if (isShortcut("focusDown", event) || isShortcut("focusUp", event)) {
    actions.moveFocus(key === "ArrowDown" ? 1 : -1);
    return true;
  }
  if (isShortcut("toggleSelected", event) && activeRow?.kind === "ref") {
    if (!event.repeat) actions.toggle(activeRow);
    return true;
  }
  if (event.shiftKey && activeRow?.kind === "ref")
    if (key === "ArrowDown" || key === "ArrowUp") {
      actions.extend(key === "ArrowDown" ? 1 : -1);
      return true;
    }
  if (key.length === 1 && key !== " " && !modified && !event.altKey) {
    actions.search();
    return false;
  }
  switch (key) {
    case "PageDown":
      actions.setActive(stepRow(rows, activeRow?.id, actions.pageSize));
      return true;
    case "PageUp":
      actions.setActive(stepRow(rows, activeRow?.id, -actions.pageSize));
      return true;
    case "ArrowDown":
      actions.setActive(stepRow(rows, activeRow?.id, 1));
      return true;
    case "ArrowUp":
      actions.setActive(stepRow(rows, activeRow?.id, -1));
      return true;
    case "Home":
      actions.setActive(rows[0]?.id);
      return true;
    case "End":
      actions.setActive(rows.at(-1)?.id);
      return true;
    case "ArrowRight": {
      if (
        activeRow === undefined ||
        activeRow.kind === "ref" ||
        activeRow.kind === "stash"
      )
        return false;
      if (!activeRow.expanded) actions.expand(activeRow);
      else {
        const child =
          rows[rows.findIndex((row) => row.id === activeRow.id) + 1];
        if (
          child !== undefined &&
          child.kind !== "section" &&
          child.parentId === activeRow.id
        )
          actions.setActive(child.id);
      }
      return true;
    }
    case "ArrowLeft":
      if (activeRow === undefined) return false;
      if (
        activeRow.kind !== "ref" &&
        activeRow.kind !== "stash" &&
        activeRow.expanded
      )
        actions.collapse(activeRow);
      else if (activeRow.kind !== "section")
        actions.setActive(activeRow.parentId);
      return true;
    case "Enter":
      if (activeRow === undefined || !isPressed("Enter", event)) return false;
      if (!event.repeat) actions.activate(activeRow);
      return true;
    case " ":
      if (
        activeRow === undefined ||
        activeRow.kind === "ref" ||
        !isPressed(" ", event)
      )
        return false;
      if (!event.repeat) actions.activate(activeRow);
      return true;
    case "Escape":
      if (!actions.hasQuery) return false;
      actions.clearQuery();
      return true;
    default:
      return false;
  }
}

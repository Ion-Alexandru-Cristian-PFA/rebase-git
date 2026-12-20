import { type RefObject, useLayoutEffect, useRef } from "react";
import {
  type BranchesSidebarItem,
  isSectionItem,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";

export interface PlacedRow {
  readonly index: number;
  readonly item: BranchesSidebarItem;
  readonly key: number | string | bigint;
  readonly size: number;
  readonly start: number;
}

interface MountedRow {
  readonly node: HTMLElement;
  readonly start: number;
}

interface RegionLayout {
  readonly items: readonly BranchesSidebarItem[];
  readonly placed: readonly PlacedRow[];
  readonly viewport: Viewport;
  readonly rows: ReadonlyMap<string, MountedRow>;
}

interface Viewport {
  readonly height: number;
  readonly top: number;
}

const motionTiming = { duration: 150, easing: "ease-out" };
const maxFadedRows = 40;

export function useRowMotion(
  listRef: RefObject<HTMLDivElement | null>,
  items: readonly BranchesSidebarItem[],
  placed: readonly PlacedRow[],
  viewport: Viewport,
) {
  const previous = useRef<RegionLayout>(undefined);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const before = previous.current;
    if (before?.items === items && sameLayout(before, placed, viewport)) return;
    const after = {
      items,
      placed,
      viewport,
      rows: mountedRows(list, placed, viewport),
    };
    previous.current = after;
    if (
      before !== undefined &&
      before.items !== items &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      animateRows(list, before, after);
  });
}

function sameLayout(
  before: RegionLayout,
  placed: readonly PlacedRow[],
  viewport: Viewport,
) {
  return (
    before.placed.length === placed.length &&
    placed.every((row, position) => {
      const previous = before.placed[position];
      return (
        previous !== undefined &&
        previous.index === row.index &&
        previous.key === row.key &&
        previous.start === row.start &&
        pinnedRow(previous, before.viewport) === pinnedRow(row, viewport)
      );
    })
  );
}

function pinnedRow({ item, size, start }: PlacedRow, viewport: Viewport) {
  return (
    isSectionItem(item) &&
    (start < viewport.top || start + size > viewport.top + viewport.height)
  );
}

function mountedRows(
  list: HTMLElement,
  placed: readonly PlacedRow[],
  viewport: Viewport,
): Map<string, MountedRow> {
  const nodes = new Map(
    Array.from(list.children).flatMap((node) =>
      node instanceof HTMLElement && node.dataset.index !== undefined
        ? [[Number(node.dataset.index), node]]
        : [],
    ),
  );
  return new Map(
    placed.flatMap((row) => {
      const node = nodes.get(row.index);
      return node === undefined || pinnedRow(row, viewport)
        ? []
        : [[row.item.id, { node, start: row.start }]];
    }),
  );
}

function animateRows(
  list: HTMLElement,
  before: RegionLayout,
  after: RegionLayout,
) {
  const removed = [...before.rows].filter(([id]) => !after.rows.has(id));
  const remaining = removed.length === 0 ? undefined : itemIds(after.items);
  const exiting = removed.filter(([id]) => !remaining?.has(id));
  const added = [...after.rows].filter(([id]) => !before.rows.has(id));
  const known = added.length === 0 ? undefined : itemIds(before.items);
  const entering = added.filter(([id]) => !known?.has(id));
  if (exiting.length + entering.length > maxFadedRows) return;
  for (const [, row] of exiting) fadeOut(list, row);
  let riding = 0;
  for (const [id, { node, start }] of after.rows) {
    const previous = before.rows.get(id);
    if (previous === undefined && !known?.has(id)) {
      node.animate([{ opacity: 0 }, { opacity: 1 }], motionTiming);
      continue;
    }
    const offset =
      previous === undefined
        ? riding
        : previous.start - start + remainingTravel(node);
    riding = offset;
    if (offset !== 0)
      node.animate(
        [{ translate: `0 ${offset}px` }, { translate: "0 0" }],
        motionTiming,
      );
  }
}

function itemIds(items: readonly BranchesSidebarItem[]): Set<string> {
  return new Set(items.map(({ id }) => id));
}

function fadeOut(list: HTMLElement, { node, start }: MountedRow) {
  const copy = node.cloneNode(true) as HTMLElement;
  for (const element of [
    copy,
    ...copy.querySelectorAll("[id], [data-index]"),
  ]) {
    element.removeAttribute("id");
    element.removeAttribute("data-index");
  }
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.style.pointerEvents = "none";
  copy.style.position = "absolute";
  copy.style.top = `${start}px`;
  copy.style.width = "100%";
  list.prepend(copy);
  copy
    .animate([{ opacity: 1 }, { opacity: 0 }], motionTiming)
    .addEventListener("finish", () => copy.remove(), { once: true });
}

function remainingTravel(node: HTMLElement): number {
  if (node.getAnimations().length === 0) return 0;
  const [, y = "0"] = getComputedStyle(node).translate.split(" ");
  return Number.parseFloat(y);
}

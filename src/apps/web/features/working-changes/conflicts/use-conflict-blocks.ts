import type { Virtualizer } from "@tanstack/react-virtual";
import { type RefObject, useMemo, useRef, useState } from "react";
import type { ConflictExcerpt } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";

export interface ExcerptBlock {
  readonly position: number;
  readonly line: number;
  readonly end: number;
}

export interface ShownBlocks {
  readonly blocks: readonly ExcerptBlock[];
  readonly active: number | undefined;
  readonly request: number;
  readonly choose: (position: number) => void;
  readonly reached: (block: HTMLElement) => void;
}

const blockLead = 48;

export function useConflictBlocks(
  excerpts: readonly ConflictExcerpt[],
  pane: RefObject<HTMLElement | null>,
  rows: Virtualizer<HTMLElement, Element>,
) {
  const [chosen, setChosen] = useState({
    position: 0,
    request: 0,
    ahead: false,
  });
  const reveal = useRef<{ readonly focus: boolean } | null>(null);
  const byExcerpt = useMemo(() => excerptBlocks(excerpts), [excerpts]);
  const blocks = byExcerpt.flat();
  const active = blocks[Math.min(chosen.position, blocks.length - 1)];
  const seek = (position: number, focus: boolean) => {
    const excerpt = byExcerpt.findIndex((within) =>
      within.some((block) => block.position === position),
    );
    if (excerpt < 0) return;
    reveal.current = { focus };
    setChosen(({ request }) => ({
      position,
      request: request + 1,
      ahead: false,
    }));
    if (!rows.getVirtualItems().some(({ index }) => index === excerpt))
      rows.scrollToIndex(excerpt, { align: "start" });
  };
  const reached = (block: HTMLElement) => {
    const wanted = reveal.current;
    const element = pane.current;
    if (wanted === null || element === null) return;
    reveal.current = null;
    const shown = element.getBoundingClientRect();
    const { top } = block.getBoundingClientRect();
    element.scrollBy({ top: top - shown.top - blockLead });
    if (wanted.focus)
      block
        .querySelector<HTMLElement>("[data-merge-conflict-action]")
        ?.focus({ preventScroll: true });
  };
  const choose = (position: number) =>
    setChosen((current) =>
      current.position === position && !current.ahead
        ? current
        : { ...current, position, ahead: false },
    );
  const next = (direction: 1 | -1) => {
    if (active === undefined) return undefined;
    const ahead =
      chosen.ahead && direction === 1 && active.position === chosen.position;
    return blocks[active.position + (ahead ? 0 : direction)];
  };
  return {
    count: blocks.length,
    ahead: chosen.ahead,
    arrive: () =>
      setChosen((current) =>
        current.ahead ? { ...current, ahead: false } : current,
      ),
    active,
    next,
    move: (direction: 1 | -1, focus = false) => {
      const block = next(direction);
      if (block !== undefined) seek(block.position, focus);
      return block !== undefined;
    },
    first: (focus: boolean) => seek(0, focus),
    last: (focus: boolean) => seek(blocks.length - 1, focus),
    goTo: (line: number, focus: boolean) => {
      const block = blocks.find((within) => within.line >= line);
      if (block !== undefined) seek(block.position, focus);
    },
    show: () => {
      if (active !== undefined) seek(active.position, false);
    },
    chooseAt: (excerpt: number, row: number) => {
      const line = (excerpts[excerpt]?.line ?? 0) + row;
      const block = byExcerpt[excerpt]?.find(
        (within) => line >= within.line && line <= within.end,
      );
      if (block !== undefined) choose(block.position);
    },
    resolved: () => setChosen((current) => ({ ...current, ahead: true })),
    within: (excerpt: number): ShownBlocks => ({
      blocks: byExcerpt[excerpt] ?? [],
      active: active?.position,
      request: chosen.request,
      choose,
      reached,
    }),
  };
}

function excerptBlocks(excerpts: readonly ConflictExcerpt[]) {
  let position = 0;
  return excerpts.map(({ line, text }) => {
    const rows = text.split("\n");
    return rows.flatMap((content, index): ExcerptBlock[] => {
      if (!/^<{7}(?:\s|$)/.test(content)) return [];
      const length = rows
        .slice(index)
        .findIndex((row) => /^>{7}(?:\s|$)/.test(row));
      return [
        {
          position: position++,
          line: line + index,
          end: line + index + Math.max(length, 0),
        },
      ];
    });
  });
}

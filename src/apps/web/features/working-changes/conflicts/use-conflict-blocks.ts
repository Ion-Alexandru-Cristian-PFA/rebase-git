import type { Virtualizer } from "@tanstack/react-virtual";
import { type RefObject, useMemo, useRef, useState } from "react";
import type { ConflictExcerpt } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";

export interface ExcerptBlock {
  readonly position: number;
  readonly line: number;
}

export interface ShownBlocks {
  readonly blocks: readonly ExcerptBlock[];
  readonly active: number | undefined;
  readonly request: number;
  readonly choose: (position: number) => void;
  readonly reached: (block: HTMLElement) => void;
}

interface Reveal {
  readonly align: "lead" | "visible";
  readonly focus: boolean;
}

const blockLead = 48;

export function useConflictBlocks(
  excerpts: readonly ConflictExcerpt[],
  pane: RefObject<HTMLElement | null>,
  rows: Virtualizer<HTMLElement, Element>,
) {
  const [chosen, setChosen] = useState({ position: 0, request: 0 });
  const reveal = useRef<Reveal | null>(null);
  const byExcerpt = useMemo(() => excerptBlocks(excerpts), [excerpts]);
  const blocks = byExcerpt.flat();
  const active = blocks[Math.min(chosen.position, blocks.length - 1)];
  const seek = (position: number, next: Reveal) => {
    const excerpt = byExcerpt.findIndex((within) =>
      within.some((block) => block.position === position),
    );
    if (excerpt < 0) return;
    reveal.current = next;
    setChosen(({ request }) => ({ position, request: request + 1 }));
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
    if (
      wanted.align === "lead" ||
      top < shown.top ||
      top > shown.bottom - blockLead
    )
      element.scrollBy({ top: top - shown.top - blockLead });
    if (wanted.focus)
      block
        .querySelector<HTMLElement>("[data-merge-conflict-action]")
        ?.focus({ preventScroll: true });
  };
  return {
    count: blocks.length,
    active,
    move: (direction: 1 | -1, focus = false) => {
      const next = (active?.position ?? 0) + direction;
      seek(Math.max(0, Math.min(blocks.length - 1, next)), {
        align: "lead",
        focus,
      });
    },
    keepInView: () => {
      reveal.current = { align: "visible", focus: false };
      setChosen(({ position, request }) => ({
        position,
        request: request + 1,
      }));
    },
    within: (excerpt: number): ShownBlocks => ({
      blocks: byExcerpt[excerpt] ?? [],
      active: active?.position,
      request: chosen.request,
      choose: (position) =>
        setChosen((current) =>
          current.position === position ? current : { ...current, position },
        ),
      reached,
    }),
  };
}

function excerptBlocks(excerpts: readonly ConflictExcerpt[]) {
  let position = 0;
  return excerpts.map(({ line, text }) =>
    text
      .split("\n")
      .flatMap((content, index): ExcerptBlock[] =>
        /^<{7}(?:\s|$)/.test(content)
          ? [{ position: position++, line: line + index }]
          : [],
      ),
  );
}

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
  return {
    count: blocks.length,
    active,
    move: (direction: 1 | -1, focus = false) => {
      const next =
        chosen.ahead && direction === 1 && active?.position === chosen.position
          ? chosen.position
          : (active?.position ?? 0) + direction;
      seek(Math.max(0, Math.min(blocks.length - 1, next)), focus);
    },
    resolved: () => setChosen((current) => ({ ...current, ahead: true })),
    within: (excerpt: number): ShownBlocks => ({
      blocks: byExcerpt[excerpt] ?? [],
      active: active?.position,
      request: chosen.request,
      choose: (position) =>
        setChosen((current) =>
          current.position === position && !current.ahead
            ? current
            : { ...current, position, ahead: false },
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

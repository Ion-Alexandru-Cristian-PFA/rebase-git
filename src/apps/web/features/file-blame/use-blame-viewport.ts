import { type File, VirtualizedFile } from "@pierre/diffs";
import { useVirtualizer } from "@pierre/diffs/react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import type { LineSpan } from "#web/features/file-blame/blame-ranges.ts";

const userInputs = ["wheel", "pointerdown", "touchstart", "keydown"];

export function useBlameViewport(
  line: number | undefined,
  layout: { readonly text: string; readonly expanded: boolean },
  onShown: (lines: LineSpan) => void,
) {
  const virtualizer = useVirtualizer();
  const rendered = useRef<{
    readonly container: HTMLElement;
    readonly instance: File<number>;
  }>(undefined);
  const clamp = (target: number) => Math.min(target, lineCount(layout.text));
  const pending = useRef<{ readonly line: number; readonly top?: number }>(
    line === undefined ? undefined : { line },
  );

  const reveal = () => {
    const target =
      pending.current === undefined ? undefined : clamp(pending.current.line);
    const root = virtualizer?.getRoot();
    const { container, instance } = rendered.current ?? {};
    if (
      target === undefined ||
      virtualizer === undefined ||
      container === undefined ||
      !(root instanceof HTMLElement) ||
      root.clientHeight === 0
    )
      return;
    const row = container.shadowRoot?.querySelector(`[data-line="${target}"]`);
    if (row) {
      const top = pending.current?.top;
      const moved = top === undefined ? 0 : topWithin(root, row) - top;
      const from = root.scrollTop;
      if (Math.abs(moved) >= 1) root.scrollTop += moved;
      if (root.scrollTop === from) pending.current = undefined;
      if (top === undefined) row.scrollIntoView({ block: "center" });
      return;
    }
    const position =
      instance instanceof VirtualizedFile
        ? instance.getLinePosition(target)
        : undefined;
    if (position !== undefined)
      virtualizer.scrollTo({
        top:
          virtualizer.getOffsetInScrollContainer(container) +
          position.top -
          root.clientHeight / 2,
      });
  };

  const restore = useEffectEvent((_layout: typeof layout) => reveal());
  useLayoutEffect(() => {
    restore(layout);
    return () => {
      const root = virtualizer?.getRoot();
      const row = root instanceof HTMLElement ? topLine(root) : undefined;
      if (!(root instanceof HTMLElement) || row === undefined) return;
      if (root.scrollTop > 0)
        pending.current ??= {
          line: Number(row.getAttribute("data-line")),
          top: topWithin(root, row),
        };
    };
  }, [layout, virtualizer]);
  useEffect(() => {
    const root = virtualizer?.getRoot();
    const release = () => {
      pending.current = undefined;
    };
    for (const input of userInputs)
      root?.addEventListener(input, release, { passive: true });
    return () => {
      for (const input of userInputs) root?.removeEventListener(input, release);
    };
  }, [virtualizer]);

  return {
    revealLine: (target: number) => {
      pending.current = { line: target };
      reveal();
    },
    rendered: (container: HTMLElement, instance: File<number>) => {
      rendered.current = { container, instance };
      queueMicrotask(reveal);
      const lines = renderedLines(container);
      if (lines !== undefined) onShown(lines);
    },
  };
}

function topLine(scroller: Element) {
  const { top } = scroller.getBoundingClientRect();
  const lines = scroller
    .querySelector("diffs-container")
    ?.shadowRoot?.querySelectorAll("[data-line]");
  return [...(lines ?? [])].find(
    (line) => line.getBoundingClientRect().bottom > top + 1,
  );
}

function topWithin(root: Element, row: Element) {
  return row.getBoundingClientRect().top - root.getBoundingClientRect().top;
}

function renderedLines(container: HTMLElement): LineSpan | undefined {
  const lines = container.shadowRoot?.querySelectorAll("[data-line]");
  const start = Number(lines?.[0]?.getAttribute("data-line"));
  const end = Number(lines?.[lines.length - 1]?.getAttribute("data-line"));
  return start > 0 && end >= start ? { start, end } : undefined;
}

function lineCount(text: string) {
  let count = text.endsWith("\n") ? 0 : 1;
  for (
    let index = text.indexOf("\n");
    index >= 0;
    index = text.indexOf("\n", index + 1)
  )
    count += 1;
  return Math.max(1, count);
}

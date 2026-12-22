import { type File, VirtualizedFile } from "@pierre/diffs";
import { useVirtualizer } from "@pierre/diffs/react";
import { useRef, useState } from "react";

const initialWindow = 100;

export function useBlameViewport(line: number | undefined, text: string) {
  const virtualizer = useVirtualizer();
  const rendered = useRef<{
    readonly container: HTMLElement;
    readonly instance: File<number>;
  }>(undefined);
  const clamp = (target: number) => Math.min(target, lineCount(text));
  const [start] = useState(() =>
    line === undefined ? undefined : clamp(line),
  );
  const pending = useRef(start);
  const [shown, setShown] = useState(() => ({
    start: (start ?? 1) - initialWindow,
    end: (start ?? 1) + initialWindow,
  }));

  const reveal = () => {
    const target = pending.current;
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
      pending.current = undefined;
      row.scrollIntoView({ block: "center" });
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

  return {
    shows: (lineNumber: number) =>
      lineNumber >= shown.start && lineNumber <= shown.end,
    revealLine: (target: number) => {
      pending.current = clamp(target);
      reveal();
    },
    rendered: (container: HTMLElement, instance: File<number>) => {
      rendered.current = { container, instance };
      queueMicrotask(reveal);
      const next = renderedLines(container);
      if (next !== undefined)
        setShown((current) =>
          current.start === next.start && current.end === next.end
            ? current
            : next,
        );
    },
  };
}

function renderedLines(container: HTMLElement) {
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

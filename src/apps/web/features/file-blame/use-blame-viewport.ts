import { type File, VirtualizedFile } from "@pierre/diffs";
import { useVirtualizer } from "@pierre/diffs/react";
import { useRef, useState } from "react";

const initialWindow = 100;

export function useBlameViewport(line: number | undefined) {
  const virtualizer = useVirtualizer();
  const rendered = useRef<{
    readonly container: HTMLElement;
    readonly instance: File<number>;
  }>(undefined);
  const revealed = useRef<"jumped" | "done">(undefined);
  const [shown, setShown] = useState(() => ({
    start: (line ?? 1) - initialWindow,
    end: (line ?? 1) + initialWindow,
  }));

  const scrollToLine = (target: number, at: number) => {
    const root = virtualizer?.getRoot();
    const { container, instance } = rendered.current ?? {};
    const position =
      instance instanceof VirtualizedFile
        ? instance.getLinePosition(target)
        : undefined;
    if (
      virtualizer === undefined ||
      position === undefined ||
      container === undefined ||
      !(root instanceof HTMLElement)
    )
      return;
    virtualizer.scrollTo({
      top:
        virtualizer.getOffsetInScrollContainer(container) +
        position.top -
        root.clientHeight * at,
    });
  };

  const revealLine = (container: HTMLElement) => {
    const root = virtualizer?.getRoot();
    if (
      line === undefined ||
      revealed.current === "done" ||
      !(root instanceof HTMLElement) ||
      root.clientHeight === 0
    )
      return;
    const target = container.shadowRoot?.querySelector(`[data-line="${line}"]`);
    if (target) {
      revealed.current = "done";
      target.scrollIntoView({ block: "center" });
    } else if (revealed.current === undefined) {
      revealed.current = "jumped";
      scrollToLine(line, 1 / 2);
    }
  };

  return {
    shows: (lineNumber: number) =>
      lineNumber >= shown.start && lineNumber <= shown.end,
    scrollToLine: (target: number) => scrollToLine(target, 1 / 3),
    rendered: (container: HTMLElement, instance: File<number>) => {
      rendered.current = { container, instance };
      revealLine(container);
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

import { useEffect, useEffectEvent, useRef } from "react";
import { usePanelRef } from "react-resizable-panels";
import { rootFontSize } from "#web/lib/root-font-size.ts";

export function useFittedPanel(
  fit: (groupRem: number) => number,
  enabled = true,
) {
  const panel = usePanelRef();
  const group = useRef<HTMLDivElement>(null);
  const resized = useRef(false);
  const resize = useEffectEvent((width: number) => {
    if (!resized.current)
      panel.current?.resize(`${fit(width / rootFontSize())}rem`);
  });
  useEffect(() => {
    if (!enabled || group.current === null) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (width > 0) resize(width);
    });
    observer.observe(group.current);
    return () => observer.disconnect();
  }, [enabled]);
  return {
    panel,
    group,
    onLayoutChanged: (
      _layout: unknown,
      { isUserInteraction }: { readonly isUserInteraction: boolean },
    ) => {
      if (isUserInteraction) resized.current = true;
    },
  };
}

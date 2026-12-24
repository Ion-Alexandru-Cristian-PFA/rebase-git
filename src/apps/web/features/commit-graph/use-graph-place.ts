import { useLayoutEffect, useMemo, useRef } from "react";
import type { Store } from "#web/platform/store/store.ts";
import { createStoredStore } from "#web/platform/store/stored-store.ts";

export interface GraphPlace {
  readonly selected?: string | undefined;
  readonly top?: string | undefined;
  readonly expanded: readonly (readonly [string, readonly string[]])[];
}

export function useGraphPlace(key: string): Store<GraphPlace | null> {
  return useMemo(
    () =>
      createStoredStore(`rebase:graph-place:v1:${key}`, decodePlace, {
        session: true,
      }),
    [key],
  );
}

export function useSaveGraphPlace(
  store: Store<GraphPlace | null>,
  current: () => GraphPlace | undefined,
) {
  const latest = useRef(current);
  useLayoutEffect(() => {
    const save = () => {
      const place = latest.current();
      if (place !== undefined) store.set(place);
    };
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [store]);
  useLayoutEffect(() => {
    latest.current = current;
  });
}

function decodePlace(saved: unknown): GraphPlace | null {
  if (typeof saved !== "object" || saved === null) return null;
  const { selected, top, expanded } = saved as Record<string, unknown>;
  if (!Array.isArray(expanded) || !expanded.every(isExpandedMerge)) return null;
  return {
    selected: typeof selected === "string" ? selected : undefined,
    top: typeof top === "string" ? top : undefined,
    expanded,
  };
}

function isExpandedMerge(
  value: unknown,
): value is readonly [string, readonly string[]] {
  return (
    Array.isArray(value) &&
    typeof value[0] === "string" &&
    Array.isArray(value[1]) &&
    value[1].every((parent) => typeof parent === "string")
  );
}

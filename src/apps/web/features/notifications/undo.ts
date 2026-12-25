import { useEffect, useEffectEvent } from "react";
import {
  isInPopup,
  isShortcut,
  isTyping,
} from "#web/features/shortcuts/shortcuts.tsx";
import { createStore } from "#web/platform/store/store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

interface UndoKey {
  readonly at: number;
  readonly title: string | undefined;
  readonly run: () => void;
}

const undoKeys = createStore<readonly UndoKey[]>([]);

const newest = (keys: readonly UndoKey[]) =>
  keys.reduce<UndoKey | undefined>(
    (latest, key) =>
      latest === undefined || key.at > latest.at ? key : latest,
    undefined,
  );

export const useNewestUndo = () => newest(useStore(undoKeys));

export function useUndoKey(
  at: number | undefined,
  undo: (() => void) | undefined,
  title: string | undefined,
) {
  const run = useEffectEvent(() => undo?.());
  useEffect(() => {
    if (at === undefined) return;
    const key = { at, title, run: () => run() };
    const others = undoKeys.getSnapshot();
    if (others.length === 0) window.addEventListener("keydown", undoLatest);
    undoKeys.set([...others, key]);
    return () => {
      const left = undoKeys.getSnapshot().filter((other) => other !== key);
      undoKeys.set(left);
      if (left.length === 0) window.removeEventListener("keydown", undoLatest);
    };
  }, [at, title]);
}

function undoLatest(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    !isShortcut("undo", event) ||
    isTyping(event.target) ||
    (isInPopup(event.target) && !isInNotice(event.target))
  )
    return;
  event.preventDefault();
  if (event.repeat) return;
  newest(undoKeys.getSnapshot())?.run();
}

function isInNotice(target: EventTarget | null) {
  return target instanceof Element && target.closest("[data-notices]") !== null;
}

import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export function focusWasLost() {
  const focused = document.activeElement;
  return (
    focused === null ||
    focused === document.body ||
    focused.closest('[role="menu"]') !== null ||
    !focused.checkVisibility()
  );
}

export function focusWhenShown(
  find: () => HTMLElement | null | undefined,
  deadline = performance.now() + 2_000,
) {
  const element = find();
  if (element?.checkVisibility({ visibilityProperty: true })) element.focus();
  else if (performance.now() < deadline)
    requestAnimationFrame(() => focusWhenShown(find, deadline));
}

export function useLostFocus(busy: boolean) {
  const [candidates, setCandidates] = useState<readonly string[]>([]);
  useEffect(() => {
    if (busy || candidates.length === 0) return;
    for (const id of candidates)
      if (focusWasLost()) document.getElementById(id)?.focus();
    setCandidates([]);
  }, [busy, candidates]);
  return setCandidates;
}

export function useFocusSurroundings(
  shown: boolean,
  element: RefObject<HTMLElement | null>,
  owner = true,
) {
  const surroundings = useRef<HTMLElement>(null);
  useEffect(() => {
    if (shown) surroundings.current = element.current?.parentElement ?? null;
    else if (owner && focusWasLost()) surroundings.current?.focus();
  }, [shown, element, owner]);
}

export function useRefocus<Value>(
  value: Value,
  refocus: (previous: Value) => void,
) {
  const previous = useRef(value);
  const restore = useEffectEvent(refocus);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = value;
    if (before !== value && document.activeElement === document.body)
      restore(before);
  }, [value]);
}

import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { focusWasLost } from "#web/lib/focus.ts";

export function ClosableScreen({
  close,
  children,
}: {
  readonly close: (() => void) | undefined;
  readonly children: (close: () => void) => ReactNode;
}) {
  const [opener] = useState(() => document.activeElement);
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!screen.current?.contains(document.activeElement))
      screen.current?.focus();
  }, []);
  const closeToOpener = () => {
    if (close === undefined) return;
    flushSync(close);
    if (focusWasLost() && opener instanceof HTMLElement) opener.focus();
  };
  const closeOnEscape = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      !(event.target instanceof Element) ||
      !(
        event.target === document.body || screen.current?.contains(event.target)
      ) ||
      holdsText(event.target)
    )
      return;
    event.preventDefault();
    closeToOpener();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => closeOnEscape(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  return (
    <div className="h-full outline-none" ref={screen} tabIndex={-1}>
      {children(closeToOpener)}
    </div>
  );
}

function holdsText(element: Element) {
  return (
    (element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement) &&
    element.value !== ""
  );
}

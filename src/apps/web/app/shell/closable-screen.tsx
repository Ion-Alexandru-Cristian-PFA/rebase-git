import { type ReactNode, useEffect, useRef, useState } from "react";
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
    if (focusWasLost()) screen.current?.focus();
  }, []);
  const closeToOpener = () => {
    if (close === undefined) return;
    flushSync(close);
    if (focusWasLost() && opener instanceof HTMLElement) opener.focus();
  };
  return (
    <div
      className="h-full outline-none"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !(event.target instanceof Element) ||
          !event.currentTarget.contains(event.target) ||
          holdsText(event.target)
        )
          return;
        event.preventDefault();
        closeToOpener();
      }}
      ref={screen}
      role="none"
      tabIndex={-1}
    >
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

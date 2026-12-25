import {
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { Button } from "#web/components/ui/button.tsx";
import { cn } from "#web/lib/utils.ts";

export function Confirmation({
  title,
  detail,
  children,
  action,
  size = "xs",
  busy = false,
  disabled = false,
  onConfirm,
  onCancel,
  className,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly children?: ReactNode;
  readonly action: string;
  readonly size?: "xs" | "default";
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly className?: string;
}) {
  const { root, cancel, onKeyDown } = useConfirmation(onCancel);
  return (
    <section
      ref={root}
      aria-busy={busy}
      aria-label={detail === undefined ? title : `${title} ${detail}`}
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1.5",
        size === "default" ? "text-body" : "text-meta",
        className,
      )}
      onKeyDown={onKeyDown}
      role="alertdialog"
    >
      <p className="min-w-48 flex-1 font-medium wrap-anywhere">
        {detail === undefined ? (
          title
        ) : (
          <>
            <span className="mr-1 text-body">{title}</span>{" "}
            <span className="font-normal text-muted-foreground">{detail}</span>
          </>
        )}
      </p>
      {children === undefined || children === null ? null : (
        <div className="basis-full text-muted-foreground">{children}</div>
      )}
      <div className="ml-auto flex gap-1.5">
        <Button
          ref={cancel}
          className="focus:ring-1 focus:ring-primary"
          onClick={onCancel}
          size={size}
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          disabled={busy || disabled}
          onClick={onConfirm}
          size={size}
          variant="danger"
        >
          {action}
        </Button>
      </div>
    </section>
  );
}

export function useConfirmation(onCancel: (() => void) | undefined) {
  const root = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    cancel.current?.focus();
    return () => {
      const active = document.activeElement;
      const lost =
        active === null ||
        active === document.body ||
        root.current?.contains(active) === true;
      if (lost && previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return {
    root,
    cancel,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Tab") return keepFocus(event, root.current);
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel?.();
    },
  };
}

function keepFocus(event: KeyboardEvent, root: HTMLElement | null) {
  const buttons = [
    ...(root?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), a[href], [tabindex='0']",
    ) ?? []),
  ];
  const edge = event.shiftKey ? buttons.at(0) : buttons.at(-1);
  if (document.activeElement !== edge) return;
  event.preventDefault();
  (event.shiftKey ? buttons.at(-1) : buttons.at(0))?.focus();
}

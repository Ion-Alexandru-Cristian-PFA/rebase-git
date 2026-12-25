import type { FileDiffMetadata } from "@pierre/diffs";

export function nameSeparators(
  container: HTMLElement,
  { hunks, additionLines }: Pick<FileDiffMetadata, "hunks" | "additionLines">,
) {
  for (const count of container.shadowRoot?.querySelectorAll(
    "[data-separator-content]",
  ) ?? [])
    count.textContent = count.textContent.replace(" unmodified", "");
  const separators =
    container.shadowRoot?.querySelectorAll<HTMLElement>(
      "[data-gutter] [data-expand-index]:not([data-separator-last])",
    ) ?? [];
  for (const separator of separators) {
    const index = Number(separator.dataset.expandIndex);
    const context = hunks[index]?.hunkContext;
    const content = separator.querySelector<HTMLElement>(
      "[data-separator-content]",
    );
    const above = hunks[index - 1];
    const repeated =
      above !== undefined &&
      additionLines
        .slice(
          above.additionLineIndex,
          above.additionLineIndex + above.additionCount,
        )
        .some((line) => line.trimEnd() === context?.trimEnd());
    if (context && content && !repeated && !/^(import|from)\b/.test(context))
      content.dataset.context = context;
  }
}

export function operateSeparators(
  container: HTMLElement,
  focused: {
    current: { readonly index: string; readonly place: number } | undefined;
  },
) {
  const separators = new Map<string, HTMLElement>();
  for (const separator of container.shadowRoot?.querySelectorAll<HTMLElement>(
    "[data-gutter] [data-expand-index]",
  ) ?? []) {
    const index = separator.dataset.expandIndex ?? "";
    if (separators.has(index)) continue;
    separators.set(index, separator);
    const buttons = [
      ...separator.querySelectorAll<HTMLElement>("[data-expand-button]"),
    ];
    for (const [place, button] of buttons.entries()) {
      button.tabIndex = place === 0 ? 0 : -1;
      button.ariaLabel = labelOf(button);
      button.onfocus = () => {
        focused.current = { index, place };
      };
      button.onblur = () =>
        queueMicrotask(() => {
          if (button.isConnected && !button.matches(":focus"))
            focused.current = undefined;
        });
    }
    separator.onkeydown = (event) => {
      const place =
        event.target instanceof HTMLElement
          ? buttons.indexOf(event.target)
          : -1;
      const button = buttons[place];
      if (button === undefined) return;
      const beside =
        buttons[place + ({ ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0)];
      const presses = event.key === "Enter" || event.key === " ";
      if (!presses && (beside === undefined || beside === button)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!presses) {
        button.tabIndex = -1;
        if (beside !== undefined) beside.tabIndex = 0;
        beside?.focus();
      } else if (!event.repeat) {
        button.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            shiftKey: event.shiftKey,
          }),
        );
      }
    };
  }
  if (focused.current === undefined || document.activeElement !== document.body)
    return;
  const { index, place } = focused.current;
  const buttons = [
    ...(separators
      .get(index)
      ?.querySelectorAll<HTMLElement>("[data-expand-button]") ?? []),
  ];
  const button = buttons[place] ?? buttons.at(-1);
  for (const other of buttons) other.tabIndex = other === button ? 0 : -1;
  const target =
    button ??
    container.closest<HTMLElement>("[role=listbox], section[tabindex]");
  focused.current = undefined;
  target?.focus({ preventScroll: true });
}

function labelOf({ dataset }: HTMLElement) {
  if (dataset.expandUp !== undefined) return "Show lines below";
  if (dataset.expandDown !== undefined) return "Show lines above";
  return "Show lines";
}

type KeyPress = Pick<
  KeyboardEvent,
  "altKey" | "code" | "ctrlKey" | "key" | "metaKey" | "shiftKey"
>;

const mac = navigator.platform.startsWith("Mac");

const macModifiers = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };

const keyNames: Readonly<Record<string, string>> = {
  " ": "Space",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  Backquote: "`",
  Delete: "Del",
  Plus: "+",
};

export function isPressed(keys: string, event: KeyPress) {
  const { modifiers, key } = parsed(keys);
  const bareDigit = /^\d$/.test(keys);
  const symbol = bareDigit || /^[^\p{L}\d ]$/u.test(key) || key === "Plus";
  return (
    event.ctrlKey === modifiers.includes("Ctrl") &&
    event.metaKey === modifiers.includes("Meta") &&
    event.altKey === modifiers.includes("Alt") &&
    (symbol || event.shiftKey === modifiers.includes("Shift")) &&
    (bareDigit ? event.key === key : isKey(key, event))
  );
}

export function keyLabel(keys: string) {
  const { modifiers, key } = parsed(keys);
  const name = keyNames[key] ?? key;
  if (!mac) return [...modifiers, name].join("+");
  return Object.entries(macModifiers)
    .flatMap(([modifier, symbol]) =>
      modifiers.includes(modifier) ? [symbol] : [],
    )
    .concat(key === "Enter" && modifiers.length > 0 ? "↩" : name)
    .join("");
}

export function ariaKeys(keys: readonly string[]) {
  return keys
    .map((alternative) => {
      const { modifiers, key } = parsed(alternative);
      const name = key.startsWith("Arrow") || key === "Delete";
      return [
        ...modifiers.map((modifier) =>
          modifier === "Ctrl" ? "Control" : modifier,
        ),
        name ? key : (keyNames[key] ?? key),
      ].join("+");
    })
    .join(" ");
}

function parsed(keys: string) {
  const names = keys.split("+");
  const key = names.pop() ?? "";
  return {
    key,
    modifiers: names.map((name) =>
      name === "Mod" ? (mac ? "Meta" : "Ctrl") : name,
    ),
  };
}

function isKey(key: string, event: KeyPress) {
  if (key === "Backquote") return event.code === key;
  if (key === "Plus") return event.key === "+";
  if (/^\d$/.test(key)) return event.code === `Digit${key}`;
  if (!/^[A-Z]$/.test(key)) return event.key === key;
  const latin = event.key.charCodeAt(0) < 128;
  return latin ? event.key.toUpperCase() === key : event.code === `Key${key}`;
}

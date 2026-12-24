import { IconEye, IconEyeOff } from "@tabler/icons-react";
import { useState } from "react";

export function HiddenText({
  value,
  showLabel,
  hideLabel,
  className = "font-mono text-badge",
}: {
  readonly value: string;
  readonly className?: string;
  readonly showLabel: string;
  readonly hideLabel: string;
}) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? IconEyeOff : IconEye;
  return (
    <button
      aria-label={shown ? hideLabel : showLabel}
      aria-pressed={shown}
      className={`cursor-pointer rounded-control outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 ${className} ${shown ? "text-foreground/90" : "select-none"}`}
      onClick={() => setShown((current) => !current)}
      type="button"
    >
      <span className={shown ? "wrap-anywhere" : "blur-xs"}>
        {shown ? value : scrambled(value)}
      </span>
      <Icon aria-hidden="true" className="ml-1.5 inline size-3.5" />
    </button>
  );
}

function scrambled(value: string) {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from(value, (character, index) =>
    "@.-_<> ".includes(character)
      ? character
      : letters[(character.charCodeAt(0) * 7 + index * 13) % letters.length],
  ).join("");
}

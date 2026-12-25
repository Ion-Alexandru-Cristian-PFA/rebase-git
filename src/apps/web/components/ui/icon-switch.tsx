import type { Icon } from "@tabler/icons-react";
import { type JSX, useId } from "react";
import { cn } from "#web/lib/utils.ts";

const groupClassName = "flex shrink-0 gap-0.5";
const itemClassName =
  "grid h-6 place-items-center rounded-control text-muted-foreground";

export interface IconOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
  readonly Icon?: Icon;
}

export function IconSwitch<Value extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly IconOption<Value>[];
  readonly value: Value;
  readonly onChange: (value: Value) => void;
}): JSX.Element {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={groupClassName}>
      {options.map((option) => (
        <label key={option.value} className="relative cursor-default">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            aria-label={option.label}
            className="peer absolute inset-0 m-0 cursor-default appearance-none opacity-0"
          />
          <span
            className={`${itemClassName} ${option.Icon === undefined ? "px-2 text-meta" : "w-7"} peer-checked:bg-sidebar-accent peer-checked:text-sidebar-accent-foreground peer-focus-visible:ring-1 peer-focus-visible:ring-sidebar-ring`}
          >
            {option.Icon === undefined ? (
              <span aria-hidden="true">{option.label}</span>
            ) : (
              <option.Icon aria-hidden="true" className="size-4" />
            )}
          </span>
        </label>
      ))}
    </div>
  );
}

export interface IconToggle {
  readonly label: string;
  readonly text?: string;
  readonly roomy?: boolean;
  readonly Icon: Icon;
  readonly pressed: boolean;
  readonly onChange: (pressed: boolean) => void;
}

export function IconToggles({
  toggles,
}: {
  readonly toggles: readonly IconToggle[];
}): JSX.Element {
  return (
    <div className={groupClassName}>
      {toggles.map((toggle) => (
        <button
          key={toggle.label}
          type="button"
          aria-label={toggle.label}
          aria-pressed={toggle.pressed}
          onClick={() => toggle.onChange(!toggle.pressed)}
          className={`${itemClassName} min-w-7 grid-flow-col gap-1.5 text-meta outline-none hover:bg-sidebar-accent/50 aria-pressed:bg-sidebar-accent aria-pressed:text-sidebar-accent-foreground focus-visible:ring-1 focus-visible:ring-sidebar-ring`}
        >
          <toggle.Icon
            aria-hidden="true"
            className={cn(
              "size-4",
              toggle.text &&
                (toggle.roomy ? "@min-[32rem]:ml-1.5" : "@min-[26rem]:ml-1.5"),
            )}
          />
          {toggle.text ? (
            <span
              aria-hidden="true"
              className={cn(
                "hidden pr-2",
                toggle.roomy ? "@min-[32rem]:block" : "@min-[26rem]:block",
              )}
            >
              {toggle.text}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

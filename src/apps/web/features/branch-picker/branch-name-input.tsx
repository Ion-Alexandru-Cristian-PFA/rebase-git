import { IconSelector } from "@tabler/icons-react";
import { type ComponentProps, useId, useState } from "react";
import { Input } from "#web/components/ui/input.tsx";
import {
  type BranchChoice,
  BranchChoiceLabel,
  branchOptionClass,
  refMatcher,
  shownBranches,
} from "#web/features/branch-picker/branch-choices.tsx";
import { cn } from "#web/lib/utils.ts";

export function BranchNameInput({
  choices,
  className,
  floating = false,
  onKeyDown,
  onPick,
  onValueChange,
  value,
  ...props
}: Omit<ComponentProps<typeof Input>, "onChange" | "value"> & {
  readonly choices: readonly BranchChoice[];
  readonly floating?: boolean;
  readonly onPick: (choice: BranchChoice) => void;
  readonly onValueChange: (value: string) => void;
  readonly value: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(!floating);
  const [typed, setTyped] = useState(false);
  const [highlighted, setHighlighted] = useState<string>();
  const matching = refMatcher(typed ? value : "");
  const matches = choices.filter(({ id }) => matching(id));
  const shown = open ? matches.slice(0, shownBranches) : [];
  const at = shown.findIndex((choice) => choiceKey(choice) === highlighted);
  const optionId = (index: number) => `${id}-${index}`;
  const pick = (choice: BranchChoice) => {
    setOpen(false);
    setHighlighted(undefined);
    onPick(choice);
  };
  const move = (index: number) => {
    const choice = shown[index];
    setHighlighted(choice && choiceKey(choice));
    document
      .getElementById(optionId(index))
      ?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className={floating ? "relative" : "contents"}>
      <Input
        aria-activedescendant={at < 0 ? undefined : optionId(at)}
        aria-autocomplete="list"
        aria-controls={`${id}-list`}
        aria-expanded={shown.length > 0}
        autoComplete="off"
        className={cn(floating && "pr-8", className)}
        onBlur={() => {
          if (floating) setOpen(false);
        }}
        onClick={() => {
          if (floating) setOpen(true);
        }}
        onChange={(event) => {
          setOpen(true);
          setTyped(true);
          setHighlighted(undefined);
          onValueChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const choice = shown[at];
          if (event.key === "ArrowDown") {
            setOpen(true);
            move(Math.min(at + 1, shown.length - 1));
          } else if (event.key === "ArrowUp") move(Math.max(at - 1, -1));
          else if (event.key === "Escape" && floating && shown.length > 0) {
            event.stopPropagation();
            setOpen(false);
          } else if (
            event.key === "Enter" &&
            (highlighted !== undefined || event.repeat)
          ) {
            setHighlighted(undefined);
            if (choice !== undefined && !event.repeat) pick(choice);
          } else {
            onKeyDown?.(event);
            return;
          }
          event.preventDefault();
        }}
        role="combobox"
        spellCheck={false}
        value={value}
        {...props}
      />
      {floating ? (
        <IconSelector
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
      ) : null}
      {shown.length === 0 ? null : (
        <div
          aria-label="Branches"
          className={cn(
            "flex flex-col overflow-y-auto",
            floating
              ? "elevation-menu absolute inset-x-0 top-full z-10 mt-1 max-h-60 p-1"
              : "max-h-40",
          )}
          id={`${id}-list`}
          role="listbox"
        >
          {shown.map((choice, index) => (
            <button
              aria-selected={index === at}
              className={branchOptionClass(index === at)}
              id={optionId(index)}
              key={choiceKey(choice)}
              onClick={() => pick(choice)}
              onMouseDown={(event) => event.preventDefault()}
              role="option"
              tabIndex={-1}
              type="button"
            >
              <BranchChoiceLabel choice={choice} current={false} />
            </button>
          ))}
          {matches.length > shown.length ? (
            <p className="px-2 py-1 text-meta text-muted-foreground">
              {(matches.length - shown.length).toLocaleString()} more, type to
              narrow
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function choiceKey({ id, target }: BranchChoice) {
  return `${target._tag}:${id}`;
}

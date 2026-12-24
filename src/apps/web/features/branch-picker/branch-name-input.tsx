import { type ComponentProps, useId, useState } from "react";
import { Input } from "#web/components/ui/input.tsx";
import {
  type BranchChoice,
  BranchChoiceLabel,
  branchOptionClass,
  shownBranches,
} from "#web/features/branch-picker/branch-choices.tsx";

export function BranchNameInput({
  choices,
  onKeyDown,
  onPick,
  onValueChange,
  value,
  ...props
}: Omit<ComponentProps<typeof Input>, "onChange" | "value"> & {
  readonly choices: readonly BranchChoice[];
  readonly onPick: (choice: BranchChoice) => void;
  readonly onValueChange: (value: string) => void;
  readonly value: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(true);
  const [typed, setTyped] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const needle = typed ? value.trim().toLowerCase() : "";
  const matches = choices.filter((choice) =>
    choice.id.toLowerCase().includes(needle),
  );
  const shown = open ? matches.slice(0, shownBranches) : [];
  const optionId = (index: number) => `${id}-${index}`;
  const pick = (choice: BranchChoice) => {
    setOpen(false);
    setHighlighted(-1);
    onPick(choice);
  };
  const move = (index: number) => {
    setHighlighted(index);
    document
      .getElementById(optionId(index))
      ?.scrollIntoView({ block: "nearest" });
  };
  return (
    <>
      <Input
        aria-activedescendant={
          highlighted < 0 ? undefined : optionId(highlighted)
        }
        aria-autocomplete="list"
        aria-controls={`${id}-list`}
        aria-expanded={shown.length > 0}
        autoComplete="off"
        onChange={(event) => {
          setOpen(true);
          setTyped(true);
          setHighlighted(-1);
          onValueChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const choice = shown[highlighted];
          if (event.key === "ArrowDown") {
            setOpen(true);
            move(Math.min(highlighted + 1, shown.length - 1));
          } else if (event.key === "ArrowUp")
            move(Math.max(highlighted - 1, -1));
          else if (event.key === "Enter" && choice !== undefined) pick(choice);
          else {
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
      {shown.length === 0 ? null : (
        <div
          aria-label="Branches"
          className="flex max-h-40 flex-col overflow-y-auto"
          id={`${id}-list`}
          role="listbox"
        >
          {shown.map((choice, index) => (
            <button
              aria-selected={index === highlighted}
              className={branchOptionClass(index === highlighted)}
              id={optionId(index)}
              key={`${choice.target._tag}:${choice.id}`}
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
    </>
  );
}

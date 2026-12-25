import { IconChevronDown } from "@tabler/icons-react";
import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type {
  ConflictFile,
  ConflictSides,
  WholeFileChoice,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import { sideName } from "#web/features/working-changes/conflicts/conflict-versions.tsx";

export const choiceOrder = ["current", "incoming", "delete"] as const;

export function choiceLabel(
  choice: WholeFileChoice,
  sides: ConflictSides | undefined,
) {
  return `Keep ${choice === "delete" ? "deletion" : sideName(sides, choice)}`;
}

export function choiceQuestion(
  paths: readonly string[],
  choice: WholeFileChoice,
  sides: ConflictSides | undefined,
) {
  const files =
    paths.length === 1 ? paths[0] : `${paths.length.toLocaleString()} files`;
  return choice === "delete"
    ? `Delete ${files}?`
    : `Keep ${files} from ${sideName(sides, choice)}?`;
}

export function choiceConfirmed(choice: WholeFileChoice) {
  return choice === "delete" ? "Delete and stage" : "Replace and stage";
}

export function WholeFileMenu({
  children,
  file,
  sides,
  disabled,
  onChoose,
}: {
  readonly children?: ReactNode;
  readonly file: ConflictFile;
  readonly sides: ConflictSides | undefined;
  readonly disabled: boolean;
  readonly onChoose: (choice: WholeFileChoice) => void;
}) {
  const [asked, setAsked] = useState<{
    readonly choice: WholeFileChoice;
    readonly revision: string;
  }>();
  const pending = asked?.revision === file.revision ? asked.choice : undefined;
  const trigger = useRef<HTMLButtonElement>(null);
  const offered = choiceOrder.filter((choice) => file.choices.includes(choice));
  if (offered.length === 0) return children;
  if (pending !== undefined)
    return (
      <Confirmation
        className="min-w-0 [&>p]:basis-auto"
        title={choiceQuestion([file.path], pending, sides)}
        action={choiceConfirmed(pending)}
        disabled={disabled}
        onCancel={() => {
          flushSync(() => setAsked(undefined));
          trigger.current?.focus();
        }}
        onConfirm={() => {
          setAsked(undefined);
          onChoose(pending);
        }}
      />
    );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={trigger}
          render={<Button size="xs" variant="ghost" />}
          disabled={disabled}
        >
          Keep whole file
          <IconChevronDown aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent finalFocus={() => trigger.current ?? false}>
          {offered.map((choice) => (
            <DropdownMenuItem
              key={choice}
              onClick={() => setAsked({ choice, revision: file.revision })}
            >
              {choiceLabel(choice, sides)}…
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {children}
    </>
  );
}

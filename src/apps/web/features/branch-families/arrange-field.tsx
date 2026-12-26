import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { BranchGroupName } from "#contracts/branch-families/branch-families.contract.ts";
import { Input } from "#web/components/ui/input.tsx";
import type {
  ArrangeEdit,
  BranchArranging,
} from "#web/features/branch-families/branch-arranging.ts";
import type { BranchChoice } from "#web/features/branch-picker/branch-choices.tsx";
import { BranchNameInput } from "#web/features/branch-picker/branch-name-input.tsx";

export function ArrangeField({
  arranging,
  choices,
  edit,
}: {
  readonly arranging: BranchArranging;
  readonly choices: readonly BranchChoice[];
  readonly edit: ArrangeEdit;
}) {
  const [text, setText] = useState(edit.initial);
  const [rejected, setRejected] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const parents = choices.filter(
    ({ id, target }) =>
      target._tag === "LocalBranch" && arranging.canBeParent(edit.names, id),
  );
  const submit = (typed: string) => {
    const name = typed.trim();
    const valid =
      edit.place === "Parent"
        ? parents.some(({ id }) => id === name)
        : BranchGroupName.safeParse(name).success;
    setRejected(!valid);
    if (valid) void arranging.submit(name);
  };
  const change = (typed: string) => {
    setText(typed);
    setRejected(false);
  };
  const field = {
    "aria-invalid": rejected,
    className: "h-7 text-body sm:h-7",
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      submit(text);
    },
    ref: input,
    value: text,
  };
  const subject =
    edit.names.length === 1
      ? edit.names[0]
      : `${edit.names.length.toLocaleString()} branches`;
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-1 px-1.5 py-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          arranging.cancel();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        arranging.cancel();
      }}
    >
      {edit.place === "Group" ? (
        <Input
          {...field}
          aria-label={
            edit.initial === "" ? "Group name" : `Rename ${edit.initial}`
          }
          autoComplete="off"
          maxLength={80}
          onChange={(event) => change(event.target.value)}
          placeholder="Group name"
        />
      ) : (
        <BranchNameInput
          {...field}
          aria-label={`Parent of ${subject}`}
          choices={parents}
          onPick={({ id }) => submit(id)}
          onValueChange={change}
          placeholder="Parent branch"
        />
      )}
      {rejected ? (
        <p className="px-1 text-meta leading-4 text-destructive" role="alert">
          {edit.place === "Group"
            ? "Enter a name."
            : "Pick a branch from the list."}
        </p>
      ) : null}
    </fieldset>
  );
}

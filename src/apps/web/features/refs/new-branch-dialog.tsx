import { useId, useRef, useState } from "react";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { LabeledCheckbox } from "#web/components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "#web/components/ui/dialog.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { branchChoices } from "#web/features/branch-picker/branch-choices.tsx";
import { BranchNameInput } from "#web/features/branch-picker/branch-name-input.tsx";
import type { NewBranch } from "#web/features/refs/ref-editing.ts";
import {
  branchNameProblem,
  type StartPoint,
} from "#web/features/refs/ref-kinds.ts";
import { refStartPoint } from "#web/features/refs/repository-refs.ts";
import { useNewBranchDefaults } from "#web/features/worktrees/worktree-settings.ts";

export function NewBranchDialog({
  canSwitch,
  refs,
  startPoint,
  onCancel,
  onCreate,
}: {
  readonly canSwitch: boolean;
  readonly refs: RepositoryRefs;
  readonly startPoint: StartPoint;
  readonly onCancel: () => void;
  readonly onCreate: (branch: NewBranch) => Promise<string | undefined>;
}) {
  const defaults = useNewBranchDefaults();
  const [name, setName] = useState(startPoint.name);
  const [base, setBase] = useState(startPoint.label);
  const [chosen, setChosen] = useState<{
    readonly inWorktree?: boolean;
    readonly follow?: boolean;
  }>({});
  const [refused, setRefused] = useState<string>();
  const [pending, setPending] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const choices = branchChoices(refs, undefined, true);
  const picked = choices.find((choice) => choice.id === base);
  const from =
    base === startPoint.label
      ? startPoint
      : picked && refStartPoint(picked.target, refs);
  const problem = name === "" ? undefined : branchNameProblem(refs, name);
  const message =
    refused ?? (pending || name.endsWith("/") ? undefined : problem);
  const { inWorktree = defaults.inWorktree } = chosen;
  const switchable = inWorktree || canSwitch;
  const follow = switchable && (chosen.follow ?? defaults.follow);
  const ready =
    name !== "" &&
    problem === undefined &&
    from !== undefined &&
    !pending &&
    !defaults.loading;
  const submit = async () => {
    if (!ready) return;
    setPending(true);
    const failure = await onCreate({ name, from, inWorktree, follow });
    setPending(false);
    setRefused(failure);
  };
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => open || pending || onCancel()}
    >
      <DialogContent
        className="max-w-105"
        finalFocus={false}
        initialFocus={() => {
          const input = field.current;
          input?.setSelectionRange(name.lastIndexOf("/") + 1, name.length);
          return input;
        }}
      >
        <form
          className="flex flex-col gap-4 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogTitle className="text-control font-semibold">
            New branch
          </DialogTitle>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label
                className="text-meta text-muted-foreground"
                htmlFor={`${id}-name`}
              >
                Name
              </label>
              <Input
                aria-describedby={
                  message === undefined ? undefined : `${id}-problem`
                }
                aria-invalid={message !== undefined}
                autoComplete="off"
                id={`${id}-name`}
                onChange={(event) => {
                  setName(event.target.value.replaceAll(/\s+/g, "-"));
                  setRefused(undefined);
                }}
                readOnly={pending}
                ref={field}
                spellCheck={false}
                value={name}
              />
              {message === undefined ? null : (
                <p
                  className="text-meta text-destructive wrap-anywhere"
                  id={`${id}-problem`}
                  role="alert"
                >
                  {message}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <label
                className="text-meta text-muted-foreground"
                htmlFor={`${id}-base`}
              >
                Base branch
              </label>
              <BranchNameInput
                aria-invalid={from === undefined}
                choices={choices}
                floating
                id={`${id}-base`}
                onPick={(choice) => setBase(choice.id)}
                onValueChange={setBase}
                readOnly={pending}
                value={base}
              />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <LabeledCheckbox
              checked={inWorktree}
              onCheckedChange={(next) =>
                setChosen({ ...chosen, inWorktree: next })
              }
            >
              Create in worktree
            </LabeledCheckbox>
            <LabeledCheckbox
              checked={follow}
              disabled={!switchable}
              onCheckedChange={(next) => setChosen({ ...chosen, follow: next })}
            >
              Switch after creating
            </LabeledCheckbox>
          </div>
          <div className="flex justify-end gap-1.5">
            <Button
              disabled={pending}
              onClick={onCancel}
              size="sm"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              disabled={!ready}
              focusableWhenDisabled
              size="sm"
              type="submit"
            >
              Create branch
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

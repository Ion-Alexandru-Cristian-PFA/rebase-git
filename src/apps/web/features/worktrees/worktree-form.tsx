import {
  type FormEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { useBranchOrigin } from "#web/features/branch-families/branch-origin.ts";
import { branchChoices } from "#web/features/branch-picker/branch-choices.tsx";
import { BranchNameInput } from "#web/features/branch-picker/branch-name-input.tsx";
import { refNameFrom, type StartPoint } from "#web/features/refs/ref-kinds.ts";
import {
  resolveWorktree,
  type WorktreeDraft,
  worktreeFolderPath,
} from "#web/features/worktrees/worktree-draft.ts";
import type { Worktrees } from "#web/features/worktrees/worktrees.ts";

export function WorktreeForm({
  worktrees,
  draft,
  fallback,
  onCancel,
  onDone,
}: {
  readonly worktrees: Worktrees;
  readonly draft: WorktreeDraft;
  readonly fallback: StartPoint | undefined;
  readonly onCancel: () => void;
  readonly onDone: () => void;
}) {
  const id = useId();
  const branchRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(draft.name);
  const [folder, setFolder] = useState<string>();
  const origin = useBranchOrigin();
  const [error, setError] = useState<string>();
  useLayoutEffect(() => {
    branchRef.current?.focus();
    branchRef.current?.select();
  }, []);
  const { refs, folder: parent } = worktrees;
  if (refs === undefined) return null;
  const {
    name: branch,
    start,
    plan,
  } = resolveWorktree(refs, refNameFrom(name), draft.start, fallback);
  const rename = (next: string) => {
    setName(next);
    setError(undefined);
  };
  const field = {
    "aria-describedby": `${id}-hint`,
    className: "h-7 text-body sm:h-7",
    id: `${id}-branch`,
    ref: branchRef,
  };
  const path =
    folder ??
    (parent === undefined || branch.length === 0
      ? ""
      : worktreeFolderPath(parent, branch));
  const hint =
    plan._tag === "Switch"
      ? `Open in ${plan.name}`
      : plan._tag === "Invalid"
        ? branch.length === 0
          ? undefined
          : plan.message
        : plan.start._tag === "Branch"
          ? `Checks out ${branch}`
          : start?.track?.name === branch
            ? `Checks out ${start.label}`
            : `New branch ${branch} from ${start?.label}`;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (plan._tag === "Switch") {
      const row = worktrees.rows.find(
        ({ worktree }) => worktree.path === plan.path,
      );
      if (row !== undefined) worktrees.switchTo(row);
      onDone();
      return;
    }
    if (plan._tag !== "Create" || path.length === 0 || worktrees.creating)
      return;
    setError(undefined);
    const failure = await worktrees.create(path.trim(), plan.start);
    if (failure !== undefined) {
      setError(failure);
      return;
    }
    if (plan.start._tag === "NewBranch") origin.record(plan.start.name, start);
    onDone();
  };
  return (
    <form
      aria-label="New worktree"
      className="flex flex-col gap-2 p-2"
      onSubmit={(event) => void submit(event)}
    >
      <p className="text-body font-medium">New worktree</p>
      <div className="flex flex-col gap-1">
        <label
          className="text-meta text-muted-foreground"
          htmlFor={`${id}-branch`}
        >
          Branch
        </label>
        {draft.start === undefined ? (
          <BranchNameInput
            {...field}
            choices={branchChoices(refs, "", undefined)}
            onPick={(choice) => rename(choice.id)}
            onValueChange={rename}
            value={name}
          />
        ) : (
          <Input
            {...field}
            autoComplete="off"
            onChange={(event) => rename(event.target.value)}
            spellCheck={false}
            value={name}
          />
        )}
      </div>
      <p
        aria-live="polite"
        className={`min-h-4 text-meta wrap-anywhere ${plan._tag === "Invalid" ? "text-destructive" : "text-muted-foreground"}`}
        id={`${id}-hint`}
      >
        {hint}
      </p>
      {plan._tag === "Switch" ? null : (
        <label className="flex flex-col gap-1" htmlFor={`${id}-folder`}>
          <span className="text-meta text-muted-foreground">Folder</span>
          <textarea
            autoComplete="off"
            className="max-h-40 min-h-7 w-full min-w-0 resize-none rounded-control border border-field-border bg-field px-[calc(--spacing(3)-1px)] py-1 text-body leading-snug break-all outline-none field-sizing-content focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            id={`${id}-folder`}
            onChange={(event) => {
              setFolder(event.target.value.replaceAll(/[\r\n]+/g, ""));
              setError(undefined);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
            rows={1}
            spellCheck={false}
            value={path}
          />
        </label>
      )}
      {error === undefined ? null : (
        <p className="text-meta text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-1.5 pt-1">
        <Button onClick={onCancel} size="xs" type="button" variant="ghost">
          Cancel
        </Button>
        <Button
          disabled={
            plan._tag === "Invalid" ||
            (plan._tag === "Create" &&
              (path.trim().length === 0 ||
                worktrees.creating ||
                !worktrees.writable))
          }
          size="xs"
          type="submit"
        >
          {plan._tag === "Switch"
            ? "Switch"
            : worktrees.creating
              ? "Creating…"
              : "Create"}
        </Button>
      </div>
    </form>
  );
}

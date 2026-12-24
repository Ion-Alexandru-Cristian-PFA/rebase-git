import {
  type KeyboardEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import {
  type BranchChoice,
  remoteChoices,
} from "#web/features/branch-picker/branch-choices.tsx";
import { BranchNameInput } from "#web/features/branch-picker/branch-name-input.tsx";
import type { RefEditing } from "#web/features/refs/ref-editing.ts";
import {
  branchNameProblem,
  refKinds,
  refNameProblem,
} from "#web/features/refs/ref-kinds.ts";
import { upstreamLabel } from "#web/features/refs/repository-refs.ts";
import {
  isShortcut,
  shortcutLabel,
} from "#web/features/shortcuts/shortcuts.tsx";

function RefNameField({
  choices,
  edit,
  label,
  onCancel,
  onSubmit,
  problem,
}: {
  readonly choices?: readonly BranchChoice[];
  readonly edit: NonNullable<RefEditing["edit"]>;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onSubmit: (
    name: string,
    message: string | undefined,
  ) => Promise<string | undefined>;
  readonly problem: (name: string) => string | undefined;
}) {
  const initialName = initialNameOf(edit);
  const tagged =
    edit.kind === "create" && edit.ref === "tag" ? edit.startPoint : undefined;
  const [name, setName] = useState(initialName);
  const [annotation, setAnnotation] = useState("");
  const [failure, setFailure] = useState<string>();
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const messageId = useId();
  useLayoutEffect(() => {
    const input = inputRef.current;
    const initialName = initialNameOf(edit);
    input?.focus();
    input?.setSelectionRange(
      edit.kind === "upstream" ? 0 : initialName.lastIndexOf("/") + 1,
      initialName.length,
    );
  }, [edit]);
  const message =
    failure ??
    (pending || name.length === 0 || choices !== undefined
      ? undefined
      : problem(name));

  const drafted =
    tagged !== undefined && (name !== "" || annotation.trim() !== "");

  const submit = async (submitted = name) => {
    if (pending) return;
    const rejected = problem(submitted);
    if (rejected !== undefined) {
      setFailure(rejected);
      return;
    }
    setFailure(undefined);
    setPending(true);
    const refused = await onSubmit(
      submitted,
      annotation.trim().length === 0 ? undefined : annotation,
    );
    setPending(false);
    if (refused !== undefined) setFailure(refused);
  };

  const change = (next: string) => {
    setName(next);
    setFailure(undefined);
  };
  const field = {
    "aria-describedby": message === undefined ? undefined : messageId,
    "aria-invalid": message !== undefined,
    "aria-label": label,
    className: "h-7 text-control sm:h-7",
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      void submit();
    },
    readOnly: pending,
    ref: inputRef,
  };

  return (
    <fieldset
      className="flex min-w-0 flex-col gap-1"
      onBlur={(event) => {
        if (
          !pending &&
          !drafted &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          onCancel();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onCancel();
      }}
    >
      {choices === undefined ? (
        <Input
          {...field}
          autoComplete="off"
          onChange={(event) => change(event.target.value)}
          spellCheck={false}
          value={name}
        />
      ) : (
        <BranchNameInput
          {...field}
          choices={choices}
          onPick={(choice) => {
            change(choice.id);
            void submit(choice.id);
          }}
          onValueChange={change}
          placeholder="No upstream"
          value={name}
        />
      )}
      {tagged !== undefined ? (
        <textarea
          aria-label="Tag message"
          className="min-h-14 w-full min-w-0 resize-none rounded-control border border-input bg-field px-[calc(--spacing(3)-1px)] py-1 text-control leading-snug outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          onChange={(event) => {
            setAnnotation(event.target.value);
            setFailure(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !isShortcut("submit", event))
              return;
            event.preventDefault();
            void submit();
          }}
          placeholder="Message (optional)"
          readOnly={pending}
          rows={2}
          spellCheck={false}
          value={annotation}
        />
      ) : null}
      {tagged !== undefined && message === undefined ? (
        <p className="flex justify-between gap-2 px-1 text-meta leading-4 text-muted-foreground">
          <span>
            <span className="font-medium text-foreground">
              {annotation.trim().length === 0 ? "Lightweight" : "Annotated"}
            </span>{" "}
            tag on {tagged.label}
          </span>
          <span>
            {annotation.trim().length === 0 ? "Enter" : shortcutLabel("submit")}
          </span>
        </p>
      ) : null}
      {message === undefined ? null : (
        <p
          className="px-1 text-meta leading-4 text-destructive"
          id={messageId}
          role="alert"
        >
          {message}
        </p>
      )}
      {tagged === undefined ? null : (
        <div className="flex justify-end gap-1.5">
          <Button onClick={onCancel} size="xs" variant="ghost">
            Cancel
          </Button>
          <Button
            disabled={pending || name === ""}
            focusableWhenDisabled
            onClick={() => void submit()}
            size="xs"
          >
            Create tag
          </Button>
        </div>
      )}
    </fieldset>
  );
}

function initialNameOf(edit: NonNullable<RefEditing["edit"]>) {
  if (edit.kind === "create") return edit.startPoint.name;
  return edit.kind === "rename"
    ? edit.branch.name
    : upstreamLabel(edit.branch.upstream);
}

export function RefEditField({
  editing,
  refs,
  level = 2,
}: {
  readonly editing: RefEditing;
  readonly refs: RepositoryRefs | undefined;
  readonly level?: number;
}) {
  const edit = editing.edit;
  if (edit === undefined || refs === undefined) return null;
  if (edit.kind === "create") {
    const { ref, startPoint } = edit;
    return (
      <div className="px-1.5 py-1">
        <RefNameField
          edit={edit}
          key={ref}
          label={refKinds[ref].draftLabel(startPoint.label)}
          onCancel={editing.cancel}
          onSubmit={editing.create}
          problem={(name) =>
            ref === "branch"
              ? branchNameProblem(refs, name)
              : refNameProblem(ref, name, refs.tags)
          }
        />
      </div>
    );
  }
  const { name: branch, upstream } = edit.branch;
  return (
    <div
      className="py-0.5"
      style={{ paddingLeft: 4 + Math.max(0, level - 2) * 18 }}
    >
      {edit.kind === "rename" ? (
        <RefNameField
          edit={edit}
          label={`Rename ${branch}`}
          onCancel={editing.cancel}
          onSubmit={(name) => editing.rename(name)}
          problem={(name) => branchNameProblem(refs, name, branch)}
        />
      ) : (
        <RefNameField
          choices={remoteChoices(refs)}
          edit={edit}
          label={`Upstream of ${branch}`}
          onCancel={editing.cancel}
          onSubmit={(name) => editing.chooseUpstream(name)}
          problem={(name) =>
            name === "" ||
            name === upstreamLabel(upstream) ||
            refs.remoteBranches.some(
              (remote) => `${remote.remote}/${remote.name}` === name,
            )
              ? undefined
              : `${name} is not a remote branch.`
          }
        />
      )}
    </div>
  );
}

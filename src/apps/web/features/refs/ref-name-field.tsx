import { IconX } from "@tabler/icons-react";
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
  refNameFrom,
  refNameProblem,
} from "#web/features/refs/ref-kinds.ts";
import { upstreamLabel } from "#web/features/refs/repository-refs.ts";
import {
  isShortcut,
  shortcutLabel,
} from "#web/features/shortcuts/shortcuts.tsx";

function RefNameField({
  canSwitch = false,
  choices,
  edit,
  label,
  onCancel,
  onSubmit,
  problem,
}: {
  readonly canSwitch?: boolean;
  readonly choices?: readonly BranchChoice[];
  readonly edit: NonNullable<RefEditing["edit"]>;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onSubmit: (
    name: string,
    options: { readonly message?: string; readonly checkout: boolean },
  ) => Promise<string | undefined>;
  readonly problem: (name: string) => string | undefined;
}) {
  const initialName = initialNameOf(edit);
  const creating = edit.kind === "create" ? edit : undefined;
  const tagging = creating?.ref === "tag";
  const [text, setText] = useState(initialName);
  const named = (typed: string) =>
    edit.kind === "upstream" ? typed : refNameFrom(typed);
  const name = named(text);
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

  const annotated = annotation.trim() !== "";
  const drafted = creating !== undefined && (text !== initialName || annotated);

  const submit = async (submitted = name, checkout = canSwitch) => {
    if (pending) return;
    const rejected = problem(submitted);
    if (rejected !== undefined) {
      setFailure(rejected);
      return;
    }
    setFailure(undefined);
    setPending(true);
    const refused = await onSubmit(submitted, {
      checkout,
      ...(annotated ? { message: annotation } : {}),
    });
    setPending(false);
    if (refused !== undefined) setFailure(refused);
  };

  const change = (next: string) => {
    setText(next);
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
          value={text}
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
          value={text}
        />
      )}
      {tagging ? (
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
      {creating !== undefined && message === undefined ? (
        <p className="flex justify-between gap-2 px-1 text-meta leading-4 text-muted-foreground">
          <span className="min-w-0 wrap-anywhere">
            {tagging ? (annotated ? "Annotated" : "Lightweight") : "New"}{" "}
            {refKinds[creating.ref].noun}{" "}
            {name === "" ? null : (
              <span className="font-medium text-foreground">{name} </span>
            )}
            {tagging ? "on" : "from"} {creating.startPoint.label}
          </span>
          {tagging ? (
            <span>{annotated ? shortcutLabel("submit") : "Enter"}</span>
          ) : null}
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
      {creating === undefined ? null : (
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button
            aria-label="Cancel"
            className="mr-auto text-muted-foreground"
            onClick={onCancel}
            size="icon-xs"
            variant="ghost"
          >
            <IconX aria-hidden="true" className="size-3.5" />
          </Button>
          {canSwitch ? (
            <Button
              disabled={pending || name === ""}
              focusableWhenDisabled
              onClick={() => void submit(name, false)}
              size="xs"
              variant="outline"
            >
              Create
            </Button>
          ) : null}
          <Button
            disabled={pending || name === ""}
            focusableWhenDisabled
            onClick={() => void submit()}
            size="xs"
          >
            {tagging
              ? "Create tag"
              : canSwitch
                ? "Create and switch"
                : "Create"}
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
  canSwitch,
  editing,
  refs,
  indent = 0,
}: {
  readonly canSwitch: boolean;
  readonly editing: RefEditing;
  readonly refs: RepositoryRefs | undefined;
  readonly indent?: number | undefined;
}) {
  const edit = editing.edit;
  if (edit === undefined || refs === undefined) return null;
  if (edit.kind === "create") {
    const { ref, startPoint } = edit;
    return (
      <div className="px-1.5 py-1">
        <RefNameField
          canSwitch={canSwitch && ref === "branch"}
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
    <div className="py-0.5" style={{ paddingLeft: Math.max(0, indent - 12) }}>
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

import { skipToken } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import type {
  StashCommands,
  StashSelection,
} from "#web/features/stashes/stashes.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function StashNameField({
  selection,
  commands,
  onDone,
}: {
  readonly selection: StashSelection;
  readonly commands: StashCommands;
  readonly onDone: () => void;
}) {
  const [initialName] = useState(
    `WIP on ${useActiveHead()?.branch ?? "(no branch)"}`,
  );
  const [name, setName] = useState(initialName);
  const scope = useRepositoryScope();
  const revision = useEnvironmentQuery(
    RepositoryChangesApi.read,
    scope === undefined
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          amend: false,
        },
    { changes: "index" },
  ).data?.revision;
  const rootRef = useRef<HTMLFieldSetElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const close = () => {
    const root = rootRef.current;
    if (root?.contains(document.activeElement))
      root.closest("section")?.querySelector("button")?.focus();
    onDone();
  };
  const submit = async () => {
    if (commands.saving) return;
    const chosen = name.trim();
    const stored = await commands.store(
      { ...selection, ...(revision === undefined ? {} : { revision }) },
      undefined,
      chosen === "" || chosen === initialName ? undefined : chosen,
    );
    if (stored) close();
  };
  const count = selection.paths.length;
  return (
    <fieldset
      className="flex min-w-0 shrink-0 flex-col gap-1.5 px-2 py-1.5 [@container_changes_(max-height:28rem)]:flex-row"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        close();
      }}
      ref={rootRef}
    >
      <Input
        aria-label="Stash name"
        autoComplete="off"
        className="h-7 text-control sm:h-7"
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void submit();
        }}
        readOnly={commands.saving}
        ref={inputRef}
        spellCheck={false}
        value={name}
      />
      <div className="flex items-center justify-end gap-1.5">
        <p className="mr-auto min-w-0 truncate px-1 text-meta text-muted-foreground [@container_changes_(max-height:28rem)]:sr-only">
          {count} {selection.section === "all" ? "" : `${selection.section} `}
          {count === 1 ? "file" : "files"}
        </p>
        <Button onClick={close} size="xs" variant="ghost">
          Cancel
        </Button>
        <Button
          disabled={commands.saving || !commands.writable}
          focusableWhenDisabled
          onClick={() => void submit()}
          size="xs"
        >
          Stash
        </Button>
      </div>
    </fieldset>
  );
}

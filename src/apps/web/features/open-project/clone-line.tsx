import { IconDownload, IconFolder } from "@tabler/icons-react";
import { type JSX, useEffect, useRef, useState } from "react";
import {
  RepositoryCatalogApi,
  type RepositoryCatalogEntry,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { useStatusToast } from "#web/features/notifications/notifications.tsx";
import type { CloneSource } from "#web/features/open-project/open-project-state.ts";
import { notCreatedMessage } from "#web/features/repository-catalog/repository-not-created.ts";
import { catalogWith } from "#web/features/repository-catalog/use-repository-catalog.ts";
import { FolderPicker } from "#web/features/repository-folder-picker/repository-folder-browser.tsx";
import {
  childPath,
  parentFolder,
} from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import {
  type CommandFailure,
  useCommand,
} from "#web/platform/query/use-command.ts";

export function cloneDestinationId(key: string) {
  return `${key}-destination`;
}

export function CloneLine({
  source,
  onClose,
  onCloned,
}: {
  readonly source: CloneSource;
  readonly onClose: () => void;
  readonly onCloned: (repository: RepositoryCatalogEntry) => void;
}): JSX.Element {
  const defaults = useEnvironmentQuery(
    RepositoryCatalogApi.defaults,
    undefined,
    {
      changes: "none",
    },
  );
  const [path, setPath] = useState<string>();
  const [percent, setPercent] = useState<number>();
  const [repositoryId] = useState(() => crypto.randomUUID());
  const [choosing, setChoosing] = useState(false);
  const clone = useCommand(RepositoryCatalogApi.clone, {
    subject: source.url,
    progress: ({ percent }) => setPercent(percent),
    answers: catalogWith,
  });
  const destination =
    path ??
    (defaults.data === undefined
      ? ""
      : childPath(defaults.data.cloneFolder, source.name));
  const statusToast = useStatusToast();
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const failure =
    clone.running ||
    clone.failure === undefined ||
    clone.failure._tag === "Cancelled"
      ? undefined
      : cloneProblem(clone.failure);
  const chooseDestination = (next: string) => {
    clone.reset();
    setPath(next);
  };

  const start = async () => {
    if (clone.running || destination.trim() === "") return;
    setPercent(0);
    const result = await clone.run({
      repositoryId,
      url: source.url,
      path: destination.trim(),
    });
    if (shown.current) {
      if (result._tag === "Ok") onCloned(result.value);
    } else if (result._tag === "Ok")
      statusToast.success(
        "clone",
        `Cloned ${result.value.name}`,
        () => onCloned(result.value),
        "Open",
      );
    else if (result._tag !== "Cancelled")
      statusToast.warning(
        "clone",
        `Couldn't clone ${source.name}`,
        cloneProblem(result),
      );
  };

  if (clone.running)
    return (
      <div className="flex items-center gap-3 pb-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-meta">
            <span className="min-w-0 wrap-anywhere text-foreground/85">
              Cloning into{" "}
              <span className="font-mono text-meta text-muted-foreground">
                {clone.latest?.input?.path ?? destination}
              </span>
            </span>
            {percent === undefined ? null : (
              <span className="text-muted-foreground tabular-nums">
                {percent}%
              </span>
            )}
          </div>
          <div
            aria-label={`Cloning ${source.name}`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={percent}
            className="h-[3px] overflow-hidden rounded-full bg-foreground/12"
            role="progressbar"
          >
            <div
              className="h-full rounded-full bg-primary transition-transform"
              style={{ transform: `translateX(${(percent ?? 0) - 100}%)` }}
            />
          </div>
        </div>
        <Button
          onClick={clone.cancel}
          size="sm"
          type="button"
          variant="outline"
        >
          Cancel
        </Button>
      </div>
    );

  return (
    <div className="pb-3">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <label
          className="shrink-0 text-meta text-muted-foreground"
          htmlFor={cloneDestinationId(source.key)}
        >
          Clone into
        </label>
        <Input
          aria-invalid={failure !== undefined}
          autoFocus
          className="h-8 min-w-0 flex-1 font-mono text-control sm:h-8"
          id={cloneDestinationId(source.key)}
          onChange={(event) => chooseDestination(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onClose();
            }
          }}
          value={destination}
        />
        <Button
          onClick={() => setChoosing(true)}
          size="sm"
          type="button"
          variant="outline"
        >
          <IconFolder aria-hidden="true" />
          Change
        </Button>
        <Button
          disabled={!clone.canRun || destination.trim() === ""}
          size="sm"
          type="submit"
        >
          <IconDownload aria-hidden="true" />
          Clone
        </Button>
      </form>
      {failure === undefined ? null : (
        <p
          aria-live="polite"
          className="mt-1.5 text-meta wrap-anywhere whitespace-pre-line text-destructive"
        >
          {failure}
        </p>
      )}
      <FolderPicker
        folder={parentFolder(destination)}
        onChosen={(folder) => chooseDestination(childPath(folder, source.name))}
        onOpenChange={setChoosing}
        open={choosing}
        title="Clone into"
      />
    </div>
  );
}

function cloneProblem(
  failure: CommandFailure<typeof RepositoryCatalogApi.clone>,
) {
  return notCreatedMessage(failure) ?? describeFailure(failure);
}

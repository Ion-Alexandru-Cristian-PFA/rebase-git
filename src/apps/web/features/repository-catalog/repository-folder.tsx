import { IconFolderQuestion } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";
import {
  RepositoryCatalogApi,
  type RepositoryCatalogEntry,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { useRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import { RemoveRepositoryButton } from "#web/features/repository-catalog/remove-repository.tsx";
import {
  catalogWith,
  useCatalogRepository,
} from "#web/features/repository-catalog/use-repository-catalog.ts";
import { FolderPicker } from "#web/features/repository-folder-picker/repository-folder-browser.tsx";
import {
  parentFolder,
  repositorySelectionError,
} from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

const maximumKnownCommits = 100;

export function RepositoryFolder({
  repositoryId,
  onRemoved,
  children,
}: {
  readonly repositoryId: string;
  readonly onRemoved: () => void;
  readonly children: ReactNode;
}) {
  const [missing, setMissing] = useState(false);
  const { refs, folderMissing } = useRepositoryRefs(repositoryId, {
    refetchOnWindowFocus: missing ? "always" : false,
  });
  const repository = useCatalogRepository(repositoryId);
  if (folderMissing !== undefined && folderMissing !== missing)
    setMissing(folderMissing);
  return missing && repository !== undefined ? (
    <MissingFolder
      knownCommits={knownCommits(refs)}
      onRemoved={onRemoved}
      repository={repository}
    />
  ) : (
    children
  );
}

function MissingFolder({
  repository,
  knownCommits,
  onRemoved,
}: {
  readonly repository: RepositoryCatalogEntry;
  readonly knownCommits: readonly string[];
  readonly onRemoved: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const locate = useCommand(RepositoryCatalogApi.locate, {
    answers: catalogWith,
  });
  return (
    <section
      aria-label="Missing folder"
      className="flex h-full flex-col items-center justify-center gap-4 bg-repository p-6 text-center"
    >
      <IconFolderQuestion
        aria-hidden="true"
        className="size-8 text-muted-foreground"
        stroke={1.25}
      />
      <div className="max-w-full space-y-1.5">
        <h1 className="line-clamp-3 text-heading font-semibold wrap-anywhere">
          {repository.name} is no longer at this path
        </h1>
        <p className="font-mono text-meta wrap-anywhere text-muted-foreground">
          {repository.path}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          disabled={!locate.canRun || locate.running}
          onClick={() => {
            locate.reset();
            setChoosing(true);
          }}
          size="sm"
        >
          Locate folder
        </Button>
        <RemoveRepositoryButton
          onRemoved={onRemoved}
          repositoryId={repository.id}
        >
          Remove from Rebase
        </RemoveRepositoryButton>
      </div>
      {locate.failure === undefined ? null : (
        <p className="text-body text-destructive" role="alert">
          {repositorySelectionError(locate.failure) ??
            describeFailure(locate.failure)}
        </p>
      )}
      <FolderPicker
        folder={parentFolder(repository.path)}
        onChosen={(path) =>
          void locate.run({ repositoryId: repository.id, path, knownCommits })
        }
        onOpenChange={setChoosing}
        open={choosing}
        title={`Locate ${repository.name}`}
      />
    </section>
  );
}

function knownCommits(refs: RepositoryRefs | undefined) {
  const tips = [
    ...(refs?.branches ?? []),
    ...(refs?.remoteBranches ?? []),
    ...(refs?.tags ?? []),
  ].flatMap(({ target }) => target ?? []);
  return [...new Set(tips)].slice(0, maximumKnownCommits);
}

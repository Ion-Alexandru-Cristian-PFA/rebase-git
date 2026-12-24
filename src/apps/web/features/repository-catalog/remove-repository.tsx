import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { ConfirmDialog } from "#web/components/ui/alert-dialog.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { forgetRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import {
  catalogWithout,
  useRepositoryCatalog,
} from "#web/features/repository-catalog/use-repository-catalog.ts";
import { pathFromHome } from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

export function RemoveRepositoryButton({
  repositoryId,
  onRemoved,
  children,
}: {
  readonly repositoryId: string;
  readonly onRemoved: () => void;
  readonly children: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const { homeFolder, repositories } = useRepositoryCatalog();
  const repository = repositories.find(({ id }) => id === repositoryId);
  const { environmentId } = useEnvironment();
  const queryClient = useQueryClient();
  const errorToast = useErrorToast();
  const removal = useCommand(RepositoryCatalogApi.remove, {
    answers: catalogWithout,
  });
  const remove = async () => {
    const result = await removal.run({ repositoryId });
    if (result._tag !== "Ok") {
      errorToast.failure("removeRepository", result);
      return;
    }
    onRemoved();
    if (environmentId !== undefined)
      forgetRepositoryRefs(queryClient, environmentId, repositoryId);
  };
  return (
    <>
      <Button
        className="text-destructive"
        disabled={!removal.canRun || removal.running}
        onClick={() => setConfirming(true)}
        size="sm"
        variant="outline"
      >
        {children}
      </Button>
      <ConfirmDialog
        action="Remove project"
        description={
          <span className="wrap-anywhere">
            {`The files in ${pathFromHome(repository?.path ?? "", homeFolder)} stay on disk.`}
          </span>
        }
        onClose={() => setConfirming(false)}
        onConfirm={() => void remove()}
        open={confirming}
        title={`Remove ${repository?.name ?? "project"} from Rebase?`}
      />
    </>
  );
}

import { useId, useState } from "react";
import { RepositoryWorktreesApi } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
import {
  SettingsField,
  SettingsRow,
} from "#web/components/ui/settings-layout.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useSettingDraft } from "#web/features/settings/setting-rows.tsx";
import { worktreeFailureMessages } from "#web/features/worktrees/worktrees.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

export function WorktreeFolderSettings({
  repositoryId,
  path,
  canConfigure,
}: {
  readonly repositoryId: string;
  readonly path: string;
  readonly canConfigure: boolean;
}) {
  const target = { repositoryId, worktreePath: path };
  const query = useEnvironmentQuery(RepositoryWorktreesApi.folder, target, {
    changes: "refs",
  });
  const save = useCommand(RepositoryWorktreesApi.setFolder, { target });
  const errorToast = useErrorToast();
  const [open, setOpen] = useState(false);
  const data = query.data;
  return (
    <SettingsRow
      title="Worktree folder"
      description={
        query.error !== null ? (
          describeFailure(query.error)
        ) : data === undefined ? undefined : (
          <span className="break-all font-mono">{data.folder}</span>
        )
      }
      {...(data === undefined || !canConfigure
        ? {}
        : {
            details: {
              label: "Worktree folder",
              open,
              onOpenChange: setOpen,
              content: (
                <FolderField
                  configured={data.configured}
                  disabled={!save.canRun}
                  folder={data.folder}
                  onSave={async (folder) => {
                    const result = await save.run({ folder });
                    errorToast.failure(
                      "saveWorktreeFolder",
                      result,
                      worktreeFailureMessages,
                    );
                    return result;
                  }}
                />
              ),
            },
          })}
    />
  );
}

function FolderField({
  folder,
  configured,
  disabled,
  onSave,
}: {
  readonly folder: string;
  readonly configured: boolean;
  readonly disabled: boolean;
  readonly onSave: (
    folder: string | null,
  ) => Promise<{ readonly _tag: string }>;
}) {
  const id = useId();
  const field = useSettingDraft({
    value: folder,
    problem: (text) =>
      text === "" ? "Enter the full path of a folder." : undefined,
    save: onSave,
  });
  return (
    <SettingsField error={field.error} id={id} label="Folder">
      <div className="flex items-center gap-2">
        <Input
          {...field.inputProps}
          autoComplete="off"
          disabled={disabled}
          id={id}
          spellCheck={false}
        />
        {configured ? (
          <Button
            disabled={disabled}
            onClick={() => {
              field.reset();
              void onSave(null);
            }}
            size="sm"
            variant="outline"
          >
            Use default
          </Button>
        ) : null}
      </div>
    </SettingsField>
  );
}

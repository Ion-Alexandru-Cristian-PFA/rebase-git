import { type ReactNode, useState } from "react";
import {
  RepositoryWorktreesApi,
  type WorktreeLocation,
  WorktreeLocationApi,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { SettingsRow } from "#web/components/ui/settings-layout.tsx";
import { SettingsSelect } from "#web/components/ui/settings-select.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useRepositoryCatalog } from "#web/features/repository-catalog/use-repository-catalog.ts";
import { FolderPath } from "#web/features/repository-folder-picker/folder-path.tsx";
import { FolderPicker } from "#web/features/repository-folder-picker/repository-folder-browser.tsx";
import { childPath } from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { useSetting } from "#web/features/settings/setting-rows.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

const title = "Worktree folder";
const labels = {
  Rebase: "Rebase folder",
  NextToProject: "Next to project",
  Folder: "Custom folder",
} satisfies Record<WorktreeLocation["_tag"], string>;

export function ServerWorktreeLocationRow() {
  const { read, save } = WorktreeLocationApi;
  const setting = useSetting(read, undefined, save);
  const errorToast = useErrorToast();
  const { homeFolder } = useRepositoryCatalog();
  const location = setting.pending?.value ?? setting.data;
  const rebaseFolder =
    homeFolder === undefined
      ? undefined
      : childPath(childPath(homeFolder, ".rebase"), "worktrees");
  return (
    <WorktreeLocationRow
      disabled={setting.busy}
      error={setting.error}
      folder={location?._tag === "Rebase" ? rebaseFolder : undefined}
      location={location}
      onChange={async (next) =>
        errorToast.failure("saveWorktreeFolder", await setting.save(next))
      }
    />
  );
}

export function RepositoryWorktreeLocationRow({
  repositoryId,
  worktreePath,
}: {
  readonly repositoryId: string;
  readonly worktreePath: string;
}) {
  const { readRepository, saveRepository } = WorktreeLocationApi;
  const setting = useSetting(readRepository, { repositoryId }, saveRepository);
  const folder = useEnvironmentQuery(
    RepositoryWorktreesApi.folder,
    { repositoryId, worktreePath },
    { changes: "refs" },
  );
  const errorToast = useErrorToast();
  const { data, pending } = setting;
  const location = pending === undefined ? data?.repository : pending.value;
  const change = async (next: WorktreeLocation | null) =>
    errorToast.failure("saveWorktreeFolder", await setting.save(next));
  return (
    <WorktreeLocationRow
      disabled={setting.busy}
      error={setting.error}
      folder={folder.data?.path}
      inherit={
        data === undefined
          ? undefined
          : {
              label: `Default (${labels[data.server._tag]})`,
              select: () => void change(null),
            }
      }
      location={location}
      onChange={change}
    />
  );
}

function WorktreeLocationRow({
  disabled,
  error,
  folder,
  inherit,
  location,
  onChange,
}: {
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly folder: string | undefined;
  readonly inherit?:
    | { readonly label: string; readonly select: () => void }
    | undefined;
  readonly location: WorktreeLocation | null | undefined;
  readonly onChange: (location: WorktreeLocation) => Promise<unknown>;
}): ReactNode {
  const [choosing, setChoosing] = useState(false);
  const custom = location?._tag === "Folder" ? location.path : undefined;
  const path = custom ?? folder;
  return (
    <SettingsRow
      description={
        error ?? (path === undefined ? undefined : <FolderPath path={path} />)
      }
      title={title}
    >
      {location === undefined ? null : (
        <SettingsSelect
          disabled={disabled}
          label={title}
          onValueChange={(next) => {
            if (next === "Default") inherit?.select();
            else if (next === "Folder") setChoosing(true);
            else void onChange({ _tag: next });
          }}
          options={[
            ...(inherit === undefined
              ? []
              : [{ label: inherit.label, value: "Default" as const }]),
            { label: labels.Rebase, value: "Rebase" },
            { label: labels.NextToProject, value: "NextToProject" },
            {
              label: labels.Folder,
              menuLabel: "Custom folder…",
              value: "Folder",
            },
          ]}
          value={location?._tag ?? "Default"}
        />
      )}
      <FolderPicker
        folder={custom}
        onChosen={(chosen) => void onChange({ _tag: "Folder", path: chosen })}
        onOpenChange={setChoosing}
        open={choosing}
        title={title}
      />
    </SettingsRow>
  );
}

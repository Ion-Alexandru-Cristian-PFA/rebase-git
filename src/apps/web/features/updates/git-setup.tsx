import { IconBrandGit } from "@tabler/icons-react";
import { minimumGitVersion } from "#contracts/git-installation/git-installation.contract.ts";
import { setupLinks } from "#contracts/source-control/source-control.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { SettingsRow, WebLink } from "#web/components/ui/settings-layout.tsx";
import {
  sourceNotes,
  UpdateDialog,
} from "#web/features/updates/update-dialog.tsx";
import { gitStages, InstallRing } from "#web/features/updates/update-ring.tsx";
import type { GitInstall } from "#web/features/updates/use-git-install.ts";

export function needsGit({ git }: GitInstall) {
  return git !== undefined && git._tag !== "Ready";
}

export function GitSetupRow({ install }: { readonly install: GitInstall }) {
  const { git, offer, progress, finished } = install;
  if (git === undefined || (git._tag === "Ready" && !finished)) return null;
  const source = offer?.installer.source ?? null;
  const description =
    git._tag === "Ready" || progress !== null ? undefined : offer ===
      undefined ? (
      <>
        Get Git {minimumGitVersion} or newer from{" "}
        <WebLink url={setupLinks.git} />
      </>
    ) : source !== null ? (
      sourceNotes[source]
    ) : git._tag === "Outdated" ? (
      `Rebase needs Git ${minimumGitVersion} or newer.`
    ) : undefined;
  return (
    <div className="mb-6 rounded-surface border bg-card py-1">
      <SettingsRow
        description={description}
        icon={<IconBrandGit aria-hidden="true" className="size-4.5" />}
        title={
          progress !== null
            ? gitStages[progress.stage].label
            : git._tag === "Ready"
              ? gitStages.Finished.label
              : git._tag === "Outdated"
                ? `Git ${git.version} is too old`
                : "Git isn't installed"
        }
      >
        <GitInstallAction install={install} variant="default" />
      </SettingsRow>
    </div>
  );
}

export function GitInstallAction({
  install,
  variant = "outline",
}: {
  readonly install: GitInstall;
  readonly variant?: "default" | "outline";
}) {
  const { offer, progress, finished } = install;
  return (
    <>
      {progress !== null || finished ? (
        <InstallRing install={install} />
      ) : offer === undefined ? null : (
        <Button
          disabled={!install.canRun}
          onClick={install.begin}
          size="sm"
          variant={variant}
        >
          {offer.action}
        </Button>
      )}
      <UpdateDialog git={install} />
    </>
  );
}

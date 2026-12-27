import { IconCircleFilled, IconDownload } from "@tabler/icons-react";
import type { DesktopUpdates } from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { PersistentNotification } from "#web/features/notifications/persistent-notification.tsx";
import { needsGit } from "#web/features/updates/git-setup.tsx";
import {
  canUpdate,
  UpdateDialog,
  updateTitle,
} from "#web/features/updates/update-dialog.tsx";
import { InstallRing, RebaseRing } from "#web/features/updates/update-ring.tsx";
import { useGitInstall } from "#web/features/updates/use-git-install.ts";
import { useRebaseUpdate } from "#web/features/updates/use-rebase-update.ts";

export function UpdateButton({
  desktopUpdates,
  productVersion,
  openingProject,
}: {
  readonly desktopUpdates: DesktopUpdates | undefined;
  readonly productVersion: string;
  readonly openingProject: boolean;
}) {
  const update = useRebaseUpdate(desktopUpdates, productVersion);
  const git = useGitInstall();
  if (update.running && git.asking) git.cancel();
  if (openingProject && needsGit(git) && !update.reconnecting) return null;
  const rebase = update.offered && !needsGit(git) ? update : undefined;
  const ring =
    git.progress !== null || git.finished ? (
      <InstallRing className="size-8" install={git} />
    ) : update.running ? (
      <RebaseRing className="size-8" update={update} />
    ) : null;
  return (
    <>
      {ring !== null ? (
        <span className="mx-auto grid size-10 shrink-0 place-items-center">
          {ring}
        </span>
      ) : git.offer === undefined && rebase === undefined ? null : (
        <button
          aria-label={updateTitle(git.offer, rebase)}
          className="relative mx-auto grid size-10 shrink-0 place-items-center rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring"
          disabled={!canUpdate(git, rebase)}
          onClick={git.offer === undefined ? update.ask : git.begin}
          type="button"
        >
          <IconDownload aria-hidden="true" className="size-5" />
          <span className="absolute top-2 right-2 size-1.75 rounded-full bg-warning ring-2 ring-sidebar" />
        </button>
      )}
      <UpdateDialog git={git} rebase={rebase} />
      {update.reconnecting ? (
        <PersistentNotification>
          <p
            className="flex items-center gap-3 px-3 py-2.5 text-control font-medium"
            role="status"
          >
            <IconCircleFilled
              aria-hidden="true"
              className="size-2 text-warning"
            />
            Reconnecting…
          </p>
        </PersistentNotification>
      ) : null}
    </>
  );
}

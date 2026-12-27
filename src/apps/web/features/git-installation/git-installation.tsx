import {
  IconBrandGit,
  IconCheck,
  IconDownload,
  IconPackage,
} from "@tabler/icons-react";
import { useEffect, useEffectEvent, useRef } from "react";
import {
  type GitInstallProgress,
  minimumGitVersion,
} from "#contracts/git-installation/git-installation.contract.ts";
import { setupLinks } from "#contracts/source-control/source-control.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { SettingsRow, WebLink } from "#web/components/ui/settings-layout.tsx";
import {
  GitInstallDialog,
  sourceNotes,
} from "#web/features/git-installation/git-install-dialog.tsx";
import {
  type GitInstall,
  useGitInstall,
} from "#web/features/git-installation/use-git-install.ts";
import { cn } from "#web/lib/utils.ts";

const checkShownMilliseconds = 1_500;

const stages = {
  Downloading: { label: "Downloading Git", Icon: IconDownload },
  Installing: { label: "Installing Git", Icon: IconPackage },
  Finished: { label: "Git installed", Icon: IconCheck },
};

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
            ? stages[progress.stage].label
            : git._tag === "Ready"
              ? stages.Finished.label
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
          disabled={install.running}
          onClick={install.begin}
          size="sm"
          variant={variant}
        >
          {offer.action}
        </Button>
      )}
      <GitInstallDialog install={install} />
    </>
  );
}

export function GitUpdateButton({
  openingProject,
}: {
  readonly openingProject: boolean;
}) {
  const install = useGitInstall();
  const { offer, progress, finished } = install;
  if (openingProject && needsGit(install)) return null;
  return (
    <>
      {progress !== null || finished ? (
        <span className="mx-auto grid size-10 shrink-0 place-items-center">
          <InstallRing className="size-8" install={install} />
        </span>
      ) : offer === undefined ? null : (
        <button
          aria-label={offer.action}
          className="relative mx-auto grid size-10 shrink-0 place-items-center rounded-control text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring"
          disabled={install.running}
          onClick={install.begin}
          type="button"
        >
          <IconDownload aria-hidden="true" className="size-5" />
          <span className="absolute top-2 right-2 size-1.75 rounded-full bg-warning ring-2 ring-sidebar" />
        </button>
      )}
      <GitInstallDialog install={install} />
    </>
  );
}

function InstallRing({
  install: { progress, finish },
  className = "size-7",
}: {
  readonly install: GitInstall;
  readonly className?: string;
}) {
  return progress === null ? (
    <FinishedRing className={className} onGone={finish} />
  ) : (
    <Ring className={cn("text-primary", className)} {...progress} />
  );
}

function FinishedRing({
  className,
  onGone,
}: {
  readonly className: string;
  readonly onGone: () => void;
}) {
  const ring = useRef<HTMLSpanElement>(null);
  const gone = useEffectEvent(onGone);
  useEffect(() => {
    const animation = ring.current?.animate(
      { opacity: [1, 1, 0], offset: [0, 0.85, 1] },
      { duration: checkShownMilliseconds, fill: "forwards" },
    );
    animation?.finished.then(gone, () => {});
    return () => animation?.cancel();
  }, []);
  return (
    <span className="flex" ref={ring}>
      <Ring
        className={cn("text-success", className)}
        percent={100}
        stage="Finished"
      />
    </span>
  );
}

function Ring({
  stage,
  percent,
  className,
}: {
  readonly stage: GitInstallProgress["stage"] | "Finished";
  readonly percent: number | null;
  readonly className: string;
}) {
  const { label, Icon } = stages[stage];
  return (
    <span
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent ?? undefined}
      className={cn("relative grid shrink-0 place-items-center", className)}
      role="progressbar"
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 -rotate-90"
        fill="none"
        strokeWidth="2"
        viewBox="0 0 28 28"
      >
        <circle className="stroke-foreground/15" cx="14" cy="14" r="12.5" />
        {percent ? (
          <circle
            className="transition-[stroke-dashoffset] duration-150 ease-linear motion-reduce:transition-none"
            cx="14"
            cy="14"
            pathLength={100}
            r="12.5"
            stroke="currentColor"
            strokeDasharray="100 200"
            strokeDashoffset={100 - percent}
            strokeLinecap="round"
          />
        ) : null}
      </svg>
      <Icon aria-hidden="true" className="size-1/2" />
    </span>
  );
}

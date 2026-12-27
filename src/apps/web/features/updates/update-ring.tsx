import {
  IconCheck,
  IconDownload,
  IconPackage,
  type TablerIcon,
} from "@tabler/icons-react";
import { useEffect, useEffectEvent, useRef } from "react";
import type { GitInstall } from "#web/features/updates/use-git-install.ts";
import type { RebaseUpdate } from "#web/features/updates/use-rebase-update.ts";
import { cn } from "#web/lib/utils.ts";

const checkShownMilliseconds = 1_500;

export const gitStages = {
  Downloading: { label: "Downloading Git", Icon: IconDownload },
  Installing: { label: "Installing Git", Icon: IconPackage },
  Finished: { label: "Git installed", Icon: IconCheck },
};

export function InstallRing({
  install: { progress, finish },
  className = "size-7",
}: {
  readonly install: GitInstall;
  readonly className?: string;
}) {
  return progress === null ? (
    <FinishedRing className={className} onGone={finish} />
  ) : (
    <Ring
      className={cn("text-primary", className)}
      percent={progress.percent}
      {...gitStages[progress.stage]}
    />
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
        {...gitStages.Finished}
      />
    </span>
  );
}

export function RebaseRing({
  update,
  className = "size-7",
}: {
  readonly update: RebaseUpdate;
  readonly className?: string;
}) {
  return (
    <Ring
      className={cn("text-primary", className)}
      Icon={IconDownload}
      label="Downloading Rebase"
      percent={update.progress}
    />
  );
}

function Ring({
  label,
  Icon,
  percent,
  className,
}: {
  readonly label: string;
  readonly Icon: TablerIcon;
  readonly percent: number | null;
  readonly className: string;
}) {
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

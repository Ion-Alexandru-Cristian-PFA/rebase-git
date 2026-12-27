import { skipToken } from "@tanstack/react-query";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { CliUpdatesApi } from "#contracts/cli-updates/cli-updates.contract.ts";
import type {
  DesktopUpdateSnapshot,
  DesktopUpdates,
} from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { RepositoryFilesystem } from "#web/features/file-paths/path-actions.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

const checkAgainAfter = 60 * 60_000;

export type RebaseUpdate = ReturnType<typeof useRebaseUpdate>;

export function useRebaseUpdate(
  desktopUpdates: DesktopUpdates | undefined,
  current: string,
) {
  const desktop = useDesktopUpdateSnapshot(desktopUpdates);
  const inBrowser =
    useContext(RepositoryFilesystem) === undefined &&
    desktopUpdates === undefined;
  const cli = useEnvironmentQuery(
    CliUpdatesApi.read,
    inBrowser ? undefined : skipToken,
    {
      changes: "cli-updates",
      refetchOnWindowFocus: true,
      staleTime: checkAgainAfter,
    },
  ).data;
  const { connected } = useEnvironment();
  const command = useCommand(CliUpdatesApi.install, { gcTime: 0 });
  const errorToast = useErrorToast();
  const [asking, setAsking] = useState(false);
  const status = desktop.snapshot?.status;
  const restarting = useRef(false);
  const showFailure = useEffectEvent((message: string) => {
    if (!restarting.current) return;
    restarting.current = false;
    errorToast.show("installUpdate", message);
  });
  useEffect(() => {
    if (status?._tag === "Error") showFailure(status.message);
  }, [status]);
  const version = status?._tag === "Ready" ? status.version : cli?.version;
  const progress = cli?.progress ?? null;

  const running = command.running || progress !== null;
  if (asking && running) setAsking(false);

  const start = async () => {
    setAsking(false);
    if (desktopUpdates !== undefined) {
      restarting.current = true;
      await desktopUpdates.installUpdate().catch(() => {
        restarting.current = false;
        errorToast.show("installUpdate");
      });
      return;
    }
    if (version === undefined) return;
    const result = await command.run({ version });
    command.reset();
    if (result._tag === "Rejected") errorToast.failure("installUpdate", result);
  };

  return {
    desktop,
    current,
    version,
    offered:
      version !== undefined &&
      (desktopUpdates !== undefined || cli?.restartable === true),
    running,
    progress,
    stopsTerminals: inBrowser,
    reconnecting: progress !== null && !connected,
    canRun: desktopUpdates !== undefined || (command.canRun && !running),
    asking,
    ask: () => setAsking(true),
    cancel: () => setAsking(false),
    start,
  };
}

function useDesktopUpdateSnapshot(desktopUpdates: DesktopUpdates | undefined) {
  const [snapshot, setSnapshot] = useState<DesktopUpdateSnapshot>();
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    if (desktopUpdates === undefined) return;
    let active = true;
    let receivedSubscriptionSnapshot = false;
    setLoadError(undefined);
    const unsubscribe = desktopUpdates.subscribe((snapshot) => {
      if (active) {
        receivedSubscriptionSnapshot = true;
        setLoadError(undefined);
        setSnapshot(snapshot);
      }
    });
    void desktopUpdates
      .getSnapshot()
      .then((snapshot) => {
        if (active && !receivedSubscriptionSnapshot) {
          setLoadError(undefined);
          setSnapshot(snapshot);
        }
      })
      .catch((error: unknown) => {
        if (active && !receivedSubscriptionSnapshot) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Update settings could not be loaded.",
          );
        }
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktopUpdates]);
  return { snapshot, loadError };
}

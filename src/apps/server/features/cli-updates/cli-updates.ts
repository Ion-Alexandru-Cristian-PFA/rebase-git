import { spawn } from "node:child_process";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { gt } from "semver";
import {
  type CliUpdate,
  type CliUpdateFailed,
  CliUpdatesApi,
} from "#contracts/cli-updates/cli-updates.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type EnvironmentFeature,
  route,
} from "#server/adapters/environment-transport/environment-routes.ts";
import { errorMessage } from "#server/error-inspection.ts";
import {
  installedVersionDirectory,
  installRelease,
  latestVersion,
  releaseChannelOf,
} from "#server/features/cli-updates/releases.ts";

const checkAgainAfter = 60 * 60_000;

export function cliUpdatesFeature({
  current,
  events,
  gitInstalled,
  restartable,
  runtimeDirectory,
}: {
  readonly current: string;
  readonly events: EnvironmentEventPublisher;
  readonly gitInstalled: () => Promise<void>;
  readonly restartable: boolean;
  readonly runtimeDirectory: string;
}): EnvironmentFeature {
  const versions = join(runtimeDirectory, "versions");
  let newest: string | undefined;
  let nextCheckAt = 0;
  let progress: number | null = null;

  const read = async (): Promise<CliUpdate | null> => {
    if (!(await installedVersionDirectory(versions))) return null;
    if (progress === null) void check();
    return newest === undefined
      ? null
      : { version: newest, restartable, progress };
  };

  const check = async () => {
    if (Date.now() < nextCheckAt) return;
    nextCheckAt = Date.now() + checkAgainAfter;
    const latest = await latestVersion(releaseChannelOf(current)).catch(
      () => newest,
    );
    const offered = latest && gt(latest, current) ? latest : undefined;
    if (offered === newest || progress !== null) return;
    newest = offered;
    events.publishChanged(undefined, "CliUpdates");
  };

  const report = (next: number | null) => {
    if (next === progress) return;
    progress = next;
    events.publishChanged(undefined, "CliUpdates");
  };

  const install = async (version: string, signal: AbortSignal) => {
    if (progress !== null) throw failed("Rebase is already updating.");
    if (!restartable || version !== newest)
      throw failed("This version is no longer offered. Try again.");
    report(0);
    try {
      await installRelease(versions, version, { signal, onPercent: report });
      await gitInstalled();
      signal.throwIfAborted();
    } catch (error) {
      report(null);
      signal.throwIfAborted();
      throw failed(errorMessage(error));
    }
    const exited = restartInto(version).finally(() => report(null));
    await Promise.race([exited, aborted(signal)]);
    if (signal.aborted) return {};
    throw failed(
      "Rebase couldn't restart. Run rebase stop, then rebase open in a terminal.",
    );
  };

  return {
    routes: [
      route(CliUpdatesApi.read, read),
      route(CliUpdatesApi.install, ({ version }, { signal }) =>
        install(version, signal),
      ),
    ],
  };
}

function restartInto(version: string) {
  const updater = spawn(
    process.execPath,
    [
      join(dirname(process.execPath), "runtime.js"),
      "update",
      "--version",
      version,
    ],
    {
      detached: true,
      stdio: ["ignore", "inherit", "inherit"],
      windowsHide: true,
    },
  );
  updater.unref();
  return once(updater, "exit").catch(() => undefined);
}

function aborted(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

function failed(detail: string): CliUpdateFailed {
  return { _tag: "CliUpdateFailed", detail };
}

import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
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

export function cliUpdatesFeature({
  current,
  events,
  restartable,
  runtimeDirectory,
}: {
  readonly current: string;
  readonly events: EnvironmentEventPublisher;
  readonly restartable: boolean;
  readonly runtimeDirectory: string;
}): EnvironmentFeature {
  const versions = join(runtimeDirectory, "versions");
  let newest: string | undefined;
  let progress: number | null = null;
  let installing: Promise<Record<string, never>> | undefined;

  const read = async (signal: AbortSignal): Promise<CliUpdate | null> => {
    if (progress === null) {
      if (!(await installedVersionDirectory(versions))) return null;
      newest = await latestVersion(releaseChannelOf(current), signal).catch(
        () => newest,
      );
    }
    return newest !== undefined && gt(newest, current)
      ? { version: newest, restartable, progress }
      : null;
  };

  const report = (next: number | null) => {
    if (next === progress) return;
    progress = next;
    events.publishChanged(undefined, "CliUpdates");
  };

  const install = async (signal: AbortSignal) => {
    const directory = await installedVersionDirectory(versions);
    if (directory === undefined || newest === undefined || !restartable)
      throw failed("There is no update to install.");
    const version = newest;
    report(0);
    try {
      await installRelease(versions, version, { signal, onPercent: report });
      await restartInto(version, directory, signal);
      return {};
    } catch (error) {
      report(null);
      signal.throwIfAborted();
      throw failed(errorMessage(error));
    }
  };

  return {
    routes: [
      route(CliUpdatesApi.read, (_, { signal }) => read(signal)),
      route(CliUpdatesApi.install, (_, { signal }) => {
        installing ??= install(signal).finally(() => {
          installing = undefined;
        });
        return installing;
      }),
    ],
  };
}

async function restartInto(
  version: string,
  directory: string,
  signal: AbortSignal,
) {
  const updater = spawn(
    process.execPath,
    [join(directory, "runtime.js"), "update", "--version", version],
    {
      detached: true,
      stdio: ["ignore", "inherit", "inherit"],
      windowsHide: true,
    },
  );
  await once(updater, "exit", { signal });
  throw new Error("Rebase couldn't restart. Run rebase update in a terminal.");
}

function failed(detail: string): CliUpdateFailed {
  return { _tag: "CliUpdateFailed", detail };
}

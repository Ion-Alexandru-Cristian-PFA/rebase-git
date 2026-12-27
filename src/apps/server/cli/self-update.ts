import { randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { gt, valid } from "semver";
import {
  ReleaseChannel,
  releaseChannels,
} from "#contracts/desktop-updates/desktop-updates.contract.ts";
import {
  browserOrigin,
  type ServerLaunch,
  startServer,
  stopServer,
} from "#server/cli/background-server.ts";
import { errorMessage } from "#server/error-inspection.ts";
import {
  installedVersionDirectory,
  installRelease,
  latestVersion,
  releaseChannelOf,
} from "#server/features/cli-updates/releases.ts";

const windows = process.platform === "win32";

export async function updateInstallation(
  home: string,
  currentVersion: string,
  requested: { readonly channel?: string; readonly version?: string },
) {
  if (requested.channel !== undefined && requested.version !== undefined)
    throw new Error("Use either --channel or --version, not both.");
  const currentChannel = releaseChannelOf(currentVersion);
  const channel = parseChannel(requested.channel ?? currentChannel);
  const versions = join(home, ".rebase", "runtime", "versions");
  const current = await installedVersionDirectory(versions);
  if (current === undefined) {
    throw new Error(
      "Updates only work for installs made with install.sh or install.ps1.",
    );
  }
  const version =
    requested.version?.replace(/^v/, "") ?? (await latestVersion(channel));
  if (valid(version) !== version)
    throw new Error(`${version} is not a Rebase release version.`);
  const allowsOlder =
    requested.version !== undefined || channel !== currentChannel;
  if (
    version === currentVersion ||
    (!allowsOlder && !gt(version, currentVersion))
  ) {
    process.stdout.write(`Rebase ${currentVersion} is up to date.\n`);
    return;
  }
  const target = join(versions, version);
  process.stdout.write(`Installing Rebase ${version}...\n`);
  await installRelease(versions, version);
  await writeLauncher(home, versions, version);
  const stopped = await warnOnFailure("Could not stop the running server", () =>
    stopServer(home, "update"),
  );
  if (stopped !== undefined)
    await removeVersionsExcept(versions, [
      basename(current),
      version,
      ...(stopped.state === "foreground" ? [stopped.marker.version] : []),
    ]);
  process.stdout.write(`Updated Rebase to ${version}.\n`);
  if (stopped?.state === "desktop") {
    process.stdout.write(
      "The Rebase desktop app keeps running its own copy of the server.\n",
    );
    return;
  }
  if (stopped?.state === "foreground") {
    if (stopped.marker.version === version) return;
    process.stdout.write(
      `Rebase ${stopped.marker.version} is still running in the foreground (PID ${stopped.marker.pid}). Press Ctrl+C there and run rebase again to use ${version}.\n`,
    );
    return;
  }
  if (stopped?.state !== "stopped") return;
  const restarted = await warnOnFailure("Could not restart the server", () =>
    startServer(home, versionLaunch(target), stopped.marker),
  );
  if (restarted !== undefined)
    process.stdout.write(`Restarted Rebase at ${browserOrigin(restarted)}\n`);
}

function parseChannel(value: string) {
  const channel = ReleaseChannel.safeParse(value);
  if (channel.success) return channel.data;
  throw new Error(
    `--channel must be ${releaseChannels.join(" or ")}. Found "${value}".`,
  );
}

async function warnOnFailure<A>(warning: string, action: () => Promise<A>) {
  try {
    return await action();
  } catch (error) {
    process.stderr.write(`Warning: ${warning}: ${errorMessage(error)}\n`);
    return undefined;
  }
}

async function writeLauncher(home: string, versions: string, version: string) {
  const launcher = windows
    ? join(home, ".rebase", "bin", "rebase.cmd")
    : join(home, ".local", "bin", "rebase");
  const contents = windows
    ? `@"%~dp0..\\runtime\\versions\\${version}\\bin\\rebase.cmd" %*\r\n`
    : `#!/bin/sh\nexec '${join(versions, version, "bin", "rebase").replaceAll("'", `'\\''`)}' "$@"\n`;
  const temporary = `${launcher}.${randomUUID()}.tmp`;
  await mkdir(dirname(launcher), { recursive: true });
  await writeFile(temporary, contents);
  await chmod(temporary, 0o755);
  await rename(temporary, launcher);
}

async function removeVersionsExcept(versions: string, kept: readonly string[]) {
  for (const entry of await readdir(versions).catch(() => [])) {
    const interrupted = entry.startsWith(".");
    if (kept.includes(entry) || (valid(entry) !== entry && !interrupted))
      continue;
    await rm(join(versions, entry), { force: true, recursive: true }).catch(
      () => undefined,
    );
  }
}

function versionLaunch(target: string): ServerLaunch {
  return {
    command: join(target, windows ? "node.exe" : "node"),
    arguments: [join(target, "runtime.js")],
  };
}

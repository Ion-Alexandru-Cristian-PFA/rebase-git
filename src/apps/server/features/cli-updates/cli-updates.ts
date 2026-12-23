import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gt, valid } from "semver";
import { z } from "zod";
import { CliUpdatesApi } from "#contracts/cli-updates/cli-updates.contract.ts";
import type { ReleaseChannel } from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { route } from "#server/adapters/environment-transport/environment-routes.ts";

export function cliUpdatesFeature(runtimeDirectory: string, current: string) {
  return {
    routes: [
      route(CliUpdatesApi.available, async (_, { signal }) => {
        if (
          !(await installedVersionDirectory(join(runtimeDirectory, "versions")))
        )
          return null;
        const latest = await latestVersion(
          releaseChannelOf(current),
          signal,
        ).catch(() => undefined);
        return latest && gt(latest, current) ? { version: latest } : null;
      }),
    ],
  };
}

export async function installedVersionDirectory(versions: string) {
  const directory = dirname(process.execPath);
  try {
    return (await realpath(dirname(directory))) === (await realpath(versions))
      ? directory
      : undefined;
  } catch {
    return undefined;
  }
}

export function releasesUrl() {
  return (
    process.env.REBASE_RELEASE_BASE_URL ??
    "https://github.com/Ion-Alexandru-Cristian-PFA/rebase-git/releases"
  );
}

export function releaseChannelOf(version: string): ReleaseChannel {
  return version.includes("-nightly.") ? "nightly" : "stable";
}

export async function latestVersion(
  channel: ReleaseChannel,
  request?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(30_000);
  const signal = request ? AbortSignal.any([request, timeout]) : timeout;
  if (channel === "nightly") {
    const api = process.env.REBASE_RELEASE_BASE_URL
      ? `${releasesUrl()}/releases`
      : "https://api.github.com/repos/Ion-Alexandru-Cristian-PFA/rebase-git/releases";
    const response = await fetch(`${api}?per_page=20`, { signal });
    if (!response.ok)
      throw new Error(`Could not list releases: HTTP ${response.status}.`);
    const nightly = z
      .array(z.object({ tag_name: z.string() }))
      .parse(await response.json())
      .find(({ tag_name }) =>
        /^v\d+\.\d+\.\d+-nightly\.\d+\.\d+$/.test(tag_name),
      );
    if (nightly) return nightly.tag_name.slice(1);
    throw new Error("Could not find the latest nightly.");
  }
  const response = await fetch(`${releasesUrl()}/latest`, {
    redirect: "manual",
    signal,
  });
  const tag = response.headers.get("location")?.match(/\/tag\/v([^/]+)$/)?.[1];
  if (!tag || !valid(tag)) {
    throw new Error(
      `Could not find the latest release: HTTP ${response.status}.`,
    );
  }
  return tag;
}

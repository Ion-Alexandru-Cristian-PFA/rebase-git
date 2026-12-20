import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gt, valid } from "semver";
import { z } from "zod";
import { CliUpdatesApi } from "#contracts/cli-updates/cli-updates.contract.ts";
import { route } from "#server/adapters/environment-transport/environment-routes.ts";

export function cliUpdatesFeature(runtimeDirectory: string, current: string) {
  return {
    routes: [
      route(CliUpdatesApi.available, async (_, { signal }) => {
        if (
          !(await installedVersionDirectory(join(runtimeDirectory, "versions")))
        )
          return null;
        const latest = await latestVersion(current, signal).catch(
          () => undefined,
        );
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

export async function latestVersion(current: string, request?: AbortSignal) {
  const timeout = AbortSignal.timeout(30_000);
  const signal = request ? AbortSignal.any([request, timeout]) : timeout;
  if (current.includes("-nightly.")) {
    const api = process.env.REBASE_RELEASE_BASE_URL
      ? `${releasesUrl()}/releases`
      : "https://api.github.com/repos/Ion-Alexandru-Cristian-PFA/rebase-git/releases";
    const releases = z.array(
      z.object({
        tag_name: z.string(),
        prerelease: z.boolean(),
        draft: z.boolean(),
      }),
    );
    for (let page = 1; ; page++) {
      const response = await fetch(`${api}?per_page=10&page=${page}`, {
        signal,
      });
      if (!response.ok)
        throw new Error(`Could not list releases: HTTP ${response.status}.`);
      const entries = releases.parse(await response.json());
      const nightly = entries.find(
        ({ tag_name, prerelease, draft }) =>
          prerelease &&
          !draft &&
          /^v\d+\.\d+\.\d+-nightly\.\d+\.\d+$/.test(tag_name),
      );
      if (nightly) return nightly.tag_name.slice(1);
      if (entries.length < 10) break;
    }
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

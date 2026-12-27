import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { valid } from "semver";
import { z } from "zod";
import type { ReleaseChannel } from "#contracts/desktop-updates/desktop-updates.contract.ts";
import { isFileSystemError } from "#server/error-inspection.ts";

const execute = promisify(execFile);
const downloadDeadlineMilliseconds = 10 * 60_000;
const windows = process.platform === "win32";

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

export function releaseArchiveName(version: string) {
  return `rebase-${version}-${process.platform}-${process.arch}.${windows ? "zip" : "tar.gz"}`;
}

export async function installRelease(
  versions: string,
  version: string,
  {
    signal,
    onPercent,
  }: {
    readonly signal?: AbortSignal;
    readonly onPercent?: (percent: number) => void;
  } = {},
) {
  const target = join(versions, version);
  if (await exists(target)) {
    await verifyExecutable(target);
    return;
  }
  const name = releaseArchiveName(version);
  const releaseUrl = `${releasesUrl()}/download/v${version}`;
  const checksums = await download(`${releaseUrl}/SHA256SUMS`, signal);
  const archive = await download(`${releaseUrl}/${name}`, signal, onPercent);
  const expected = checksums
    .toString("utf8")
    .split(/\r?\n/)
    .map((line) => line.split(/\s+\*?/))
    .find(([, file]) => file === name)?.[0];
  if (expected === undefined) throw new Error(`SHA256SUMS has no ${name}.`);
  if (createHash("sha256").update(archive).digest("hex") !== expected) {
    throw new Error(`The checksum of ${name} does not match SHA256SUMS.`);
  }

  const staging = join(versions, `.${version}-${randomUUID()}`);
  try {
    await mkdir(staging, { recursive: true });
    await writeFile(join(staging, name), archive);
    await execute(tarCommand(), ["-xf", name], { cwd: staging });
    await rm(join(staging, name));
    await verifyExecutable(staging);
    await moveVerifiedRelease(staging, target);
  } catch (error) {
    await rm(staging, { force: true, recursive: true, maxRetries: 5 }).catch(
      () => undefined,
    );
    throw error;
  }
}

async function moveVerifiedRelease(staging: string, target: string) {
  const deadline = performance.now() + 5_000;
  while (true) {
    try {
      await rename(staging, target);
      return;
    } catch (error) {
      if (
        !windows ||
        !isFileSystemError(error) ||
        !["EBUSY", "EPERM", "EACCES"].includes(error.code ?? "") ||
        performance.now() >= deadline
      )
        throw error;
    }
  }
}

async function verifyExecutable(directory: string) {
  await execute(
    windows
      ? (process.env.ComSpec ?? "cmd.exe")
      : join(directory, "bin", "rebase"),
    windows ? ["/d", "/c", ".\\rebase.cmd", "--version"] : ["--version"],
    { cwd: join(directory, "bin"), windowsHide: true, timeout: 30_000 },
  );
}

async function download(
  url: string,
  signal?: AbortSignal,
  onPercent?: (percent: number) => void,
) {
  const unreachable = (cause: unknown): never => {
    throw new Error(
      "Could not download Rebase. Check your connection and try again.",
      { cause },
    );
  };
  const deadline = AbortSignal.timeout(downloadDeadlineMilliseconds);
  const response = await fetch(url, {
    signal:
      signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
  }).catch(unreachable);
  if (!response.ok) {
    throw new Error(`Could not download ${url}: HTTP ${response.status}.`);
  }
  const size = Number(response.headers.get("content-length"));
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for await (const chunk of response.body ?? []) {
      chunks.push(chunk);
      received += chunk.length;
      if (size > 0)
        onPercent?.(Math.min(100, Math.floor((received / size) * 100)));
    }
  } catch (error) {
    unreachable(error);
  }
  return Buffer.concat(chunks);
}

export function tarCommand() {
  return windows
    ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";
}

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

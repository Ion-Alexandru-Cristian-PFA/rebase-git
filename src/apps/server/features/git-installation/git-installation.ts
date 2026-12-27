import { homedir } from "node:os";
import {
  type GitInstallation,
  GitInstallationApi,
  type GitInstallerDescription,
  type GitInstallProgress,
  type GitUpdate,
  type InstalledGit,
  minimumGitVersion,
} from "#contracts/git-installation/git-installation.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type EnvironmentFeature,
  route,
  uninterruptible,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
} from "#server/adapters/local-git/git-commands.ts";
import {
  findRootAccess,
  type GitInstaller,
  installFailed,
  installRejected,
  passwordOwner,
  type RootAccess,
  rootRunner,
} from "#server/features/git-installation/git-installer.ts";
import {
  findOnPath,
  preferInstalledGit,
} from "#server/features/git-installation/git-on-path.ts";
import { findLinuxInstaller } from "#server/features/git-installation/linux-installers.ts";
import {
  findMacInstaller,
  isApplePlaceholder,
} from "#server/features/git-installation/macos-installers.ts";
import { findWindowsInstaller } from "#server/features/git-installation/windows-installer.ts";
import type { GitLfs } from "#server/features/repository-lfs/git-lfs.ts";

interface FoundGit {
  readonly path: string;
  readonly version: string;
}

interface UpdateCheck {
  at: number;
  readonly version: string;
  update: GitUpdate | null;
}

const updateCheckAge = 24 * 60 * 60_000;

export function gitInstallationFeature({
  events,
  git,
  lfs,
}: {
  readonly events: EnvironmentEventPublisher;
  readonly git: GitCommandRunner;
  readonly lfs: GitLfs;
}): EnvironmentFeature {
  let progress: GitInstallProgress | null = null;
  let installing: Promise<GitInstallation> | undefined;
  let lastRead: InstalledGit | undefined;
  let checked: UpdateCheck | undefined;

  const read = async (): Promise<GitInstallation> => {
    if (progress === null || lastRead === undefined) {
      const found = await findGit(git);
      lastRead = await describeGit(found);
      if (found !== undefined && lastRead._tag === "Ready") checkUpdate(found);
    }
    return { git: lastRead, update: checked?.update ?? null, progress };
  };

  const checkUpdate = (found: FoundGit) => {
    if (
      checked?.version === found.version &&
      Date.now() - checked.at < updateCheckAge
    )
      return;
    const check: UpdateCheck = {
      at: Date.now(),
      version: found.version,
      update: checked?.version === found.version ? checked.update : null,
    };
    checked = check;
    void uninterruptible(() => findUpdate(found))
      .catch(() => {
        check.at = 0;
        return null;
      })
      .then((update) => {
        check.update = update;
        if (update !== null && checked === check)
          events.publishChanged(undefined, "GitInstallation");
      });
  };

  const report = (next: GitInstallProgress | null) => {
    if (next?.stage === progress?.stage && next?.percent === progress?.percent)
      return;
    progress = next;
    events.publishChanged(undefined, "GitInstallation");
  };

  const install = async (password: string | null) => {
    const before = await findGit(git);
    const installer = await findInstaller(before);
    if (installer === undefined)
      throw installFailed("Rebase can't install Git on this computer.");
    const access = installer.asRoot ? await findRootAccess() : "Direct";
    if (access === undefined)
      throw installRejected("NotAllowed", "sudo isn't installed.");
    try {
      await installer.install({
        present: before !== undefined,
        root: rootRunner(access, password, () =>
          report({ stage: "Downloading", percent: null }),
        ),
        report,
      });
      const after = await findGit(git);
      if (after === undefined || !isSupported(after.version))
        throw installFailed(
          after === undefined
            ? "The installer finished, but Git wasn't found."
            : `The newest Git here is ${after.version}. Rebase needs ${minimumGitVersion} or newer.`,
        );
      await lfs.rescan();
      progress = null;
      return await read();
    } finally {
      progress = null;
      events.publishChanged();
    }
  };

  return {
    routes: [
      route(GitInstallationApi.read, read),
      route(GitInstallationApi.install, ({ password }) => {
        installing ??= uninterruptible(() => install(password)).finally(() => {
          installing = undefined;
        });
        return installing;
      }),
    ],
  };
}

async function findGit(git: GitCommandRunner): Promise<FoundGit | undefined> {
  const found = await gitOnPath(git);
  if (found !== undefined && isSupported(found.version)) return found;
  return (await preferInstalledGit()) ? gitOnPath(git) : found;
}

async function gitOnPath(git: GitCommandRunner): Promise<FoundGit | undefined> {
  const path = await findOnPath("git");
  if (path === undefined || (await isApplePlaceholder(path))) return undefined;
  try {
    const { stdout } = await git.run({
      directory: homedir(),
      arguments: ["--version"],
    });
    const version = readGitVersion(stdout);
    return version === undefined ? undefined : { path, version };
  } catch (error) {
    if (isGitFailed(error)) return undefined;
    throw error;
  }
}

async function describeGit(found: FoundGit | undefined): Promise<InstalledGit> {
  if (found !== undefined && isSupported(found.version))
    return { _tag: "Ready", version: found.version };
  const installer =
    (await describeInstaller(await findInstaller(found))) ?? null;
  return found === undefined
    ? { _tag: "Missing", installer }
    : { _tag: "Outdated", version: found.version, installer };
}

async function findUpdate(found: FoundGit): Promise<GitUpdate | null> {
  const installer = await findInstaller(found);
  const newest = await installer?.newestVersion();
  if (newest === undefined) return null;
  const version = newest === null ? null : comparableVersion(newest);
  if (version !== null && compareVersions(version, found.version) <= 0)
    return null;
  const description = await describeInstaller(installer);
  return description === undefined ? null : { version, installer: description };
}

async function findInstaller(
  found: FoundGit | undefined,
): Promise<GitInstaller | undefined> {
  const usable =
    found !== undefined && isSupported(found.version) ? found.path : undefined;
  switch (process.platform) {
    case "win32":
      return findWindowsInstaller(usable);
    case "darwin":
      return findMacInstaller(usable);
    case "linux":
      return findLinuxInstaller(usable);
    default:
      return undefined;
  }
}

async function describeInstaller(
  installer: GitInstaller | undefined,
): Promise<GitInstallerDescription | undefined> {
  if (installer === undefined) return undefined;
  const access: RootAccess | undefined = installer.asRoot
    ? await findRootAccess()
    : "Direct";
  return access === undefined
    ? undefined
    : {
        passwordFor: access === "Password" ? passwordOwner() : null,
        source: installer.source,
      };
}

export function readGitVersion(output: string) {
  const version = /^git version (\S+)/.exec(output)?.[1];
  return version === undefined ? undefined : comparableVersion(version);
}

function comparableVersion(version: string) {
  return version
    .replace(/\.windows\.1$/, "")
    .replace(".windows.", ".")
    .replace(/[^\d.].*$/, "")
    .replace(/\.$/, "");
}

export function isSupported(version: string) {
  return compareVersions(version, minimumGitVersion) >= 0;
}

export function compareVersions(left: string, right: string) {
  const [first, second] = [left, right].map((version) =>
    version.split(".").map(Number),
  );
  const length = Math.max(first?.length ?? 0, second?.length ?? 0);
  for (let index = 0; index < length; index += 1) {
    const difference = (first?.[index] ?? 0) - (second?.[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

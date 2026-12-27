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
  findOnPath,
  preferInstalledGit,
} from "#server/adapters/local-git/git-on-path.ts";
import {
  type FoundGit,
  findRootAccess,
  type GitInstaller,
  installFailed,
  installRejected,
  passwordOwner,
  type RootAccess,
  rootRunner,
} from "#server/features/git-installation/git-installer.ts";
import { findLinuxInstaller } from "#server/features/git-installation/linux-installers.ts";
import { findMacInstaller } from "#server/features/git-installation/macos-installers.ts";
import { findWindowsInstaller } from "#server/features/git-installation/windows-installer.ts";
import type { GitLfs } from "#server/features/repository-lfs/git-lfs.ts";

interface UpdateCheck {
  readonly version: string;
  readonly update: GitUpdate | null;
  readonly nextAt: number;
}

const checkAgainAfter = 24 * 60 * 60_000;
const retryFailedCheckAfter = 60 * 60_000;

export function gitInstallationFeature({
  events,
  git,
  lfs,
}: {
  readonly events: EnvironmentEventPublisher;
  readonly git: GitCommandRunner;
  readonly lfs: GitLfs;
}): EnvironmentFeature & { readonly installed: () => Promise<void> } {
  let progress: GitInstallProgress | null = null;
  let installing: Promise<GitInstallation> | undefined;
  let lastRead: InstalledGit | undefined;
  let checked: UpdateCheck | undefined;

  const read = async (): Promise<GitInstallation> => {
    if (progress === null || lastRead === undefined) {
      const found = await findGit(git);
      lastRead = await describeGit(found);
      if (found?.supported) void checkUpdate(found);
      else checked = undefined;
    }
    return { git: lastRead, update: checked?.update ?? null, progress };
  };

  const checkUpdate = async ({ version, ...found }: FoundGit) => {
    const previous = checked?.version === version ? checked : undefined;
    if (previous !== undefined && Date.now() < previous.nextAt) return;
    const before = previous?.update ?? null;
    const checking: UpdateCheck = {
      version,
      update: before,
      nextAt: Number.POSITIVE_INFINITY,
    };
    checked = checking;
    const update = await findUpdate({ version, ...found }).catch(
      () => undefined,
    );
    if (checked !== checking) return;
    checked = {
      version,
      update: update === undefined ? before : update,
      nextAt:
        Date.now() +
        (update === undefined ? retryFailedCheckAfter : checkAgainAfter),
    };
    if (checked.update !== before)
      events.publishChanged(undefined, "GitInstallation");
  };

  const report = (next: GitInstallProgress | null) => {
    if (next?.stage === progress?.stage && next?.percent === progress?.percent)
      return;
    progress = next;
    events.publishChanged(undefined, "GitInstallation");
  };

  const install = async (password: string | null) => {
    const installer = await findInstaller(await findGit(git));
    if (installer === undefined)
      throw installFailed("Rebase can't install Git on this computer.");
    const access = installer.asRoot ? await findRootAccess() : "Direct";
    if (access === undefined)
      throw installRejected("NotAllowed", "sudo isn't installed.");
    if (access === "Password" && password === null) {
      if (checked?.update)
        checked = {
          ...checked,
          nextAt: 0,
          update: {
            ...checked.update,
            installer: {
              ...checked.update.installer,
              passwordFor: passwordOwner(),
            },
          },
        };
      throw installRejected("PasswordNeeded", "");
    }
    try {
      await installer.install({
        root: rootRunner(access, password, () =>
          report({ stage: "Downloading", percent: null }),
        ),
        report,
      });
      const installed = await findGit(git);
      if (!installed?.supported)
        throw installFailed(
          installed === undefined
            ? "The installer finished, but Git wasn't found."
            : `The newest Git here is ${installed.version}. Rebase needs ${minimumGitVersion} or newer.`,
        );
      await lfs.rescan();
    } catch (error) {
      report(null);
      throw error;
    }
    progress = null;
    checked = undefined;
    events.publishChanged();
    return read();
  };

  return {
    installed: async () => {
      await installing?.catch(() => undefined);
    },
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
  if (found?.supported) return found;
  return (await preferInstalledGit()) ? gitOnPath(git) : found;
}

async function gitOnPath(git: GitCommandRunner): Promise<FoundGit | undefined> {
  const path = await findOnPath("git");
  if (path === undefined) return undefined;
  try {
    const { stdout } = await git.run({
      directory: homedir(),
      arguments: ["--version"],
    });
    const version = readGitVersion(stdout);
    return version === undefined
      ? undefined
      : {
          path,
          version,
          supported: compareVersions(version, minimumGitVersion) >= 0,
        };
  } catch (error) {
    if (isGitFailed(error)) return undefined;
    throw error;
  }
}

async function describeGit(found: FoundGit | undefined): Promise<InstalledGit> {
  if (found?.supported) return { _tag: "Ready", version: found.version };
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
  switch (process.platform) {
    case "win32":
      return findWindowsInstaller(found);
    case "darwin":
      return findMacInstaller(found);
    case "linux":
      return findLinuxInstaller(found);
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
  const version = /^git version (\d\S*)/.exec(output)?.[1];
  return version === undefined ? undefined : comparableVersion(version);
}

function comparableVersion(version: string) {
  return version
    .replace(/\.windows\.1$/, "")
    .replace(".windows.", ".")
    .replace(/[^\d.].*$/, "")
    .replace(/\.$/, "");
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

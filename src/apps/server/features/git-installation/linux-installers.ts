import { readFile, realpath } from "node:fs/promises";
import { findOnPath } from "#server/adapters/local-git/git-on-path.ts";
import {
  countedPercent,
  type FoundGit,
  type GitInstaller,
  outputOf,
  type ReportProgress,
} from "#server/features/git-installation/git-installer.ts";

const gitCorePpa = "ppa:git-core/ppa";

export async function findLinuxInstaller(
  found: FoundGit | undefined,
): Promise<GitInstaller | undefined> {
  if (found !== undefined && (await realpath(found.path)) !== "/usr/bin/git")
    return undefined;
  if (await findOnPath("apt-get")) return aptInstaller(!found?.supported);
  if (await findOnPath("dnf")) return dnfInstaller;
  if (await findOnPath("pacman")) return pacmanInstaller;
  return undefined;
}

async function aptInstaller(needsNewer: boolean): Promise<GitInstaller> {
  const addsPpa =
    needsNewer &&
    /^UBUNTU_CODENAME="?jammy"?$/m.test(
      await readFile("/etc/os-release", "utf8").catch(() => ""),
    );
  return {
    source: addsPpa ? "GitCorePpa" : null,
    asRoot: true,
    newestVersion: async () =>
      packageVersion(
        /^ *Candidate: (\S+)$/m.exec(
          await outputOf("apt-cache", ["policy", "git"]),
        )?.[1],
      ),
    install: async ({ root, report }) => {
      const options = "-y -q -o DPkg::Lock::Timeout=300";
      await root(
        [
          "export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 LC_ALL=C",
          "apt-get update -q",
          ...(addsPpa
            ? [
                `apt-get install ${options} software-properties-common || exit`,
                `add-apt-repository -y ${gitCorePpa} || exit`,
              ]
            : []),
          `apt-get install ${options} -o APT::Status-Fd=1 git`,
        ].join("\n"),
        readAptProgress(report),
      );
    },
  };
}

const dnfInstaller: GitInstaller = {
  source: null,
  asRoot: true,
  newestVersion: async () =>
    packageVersion(
      /^git\.\S+\s+(\S+)/m.exec(
        await outputOf("dnf", ["-q", "check-upgrade", "git"], [0, 100]),
      )?.[1],
    ),
  install: async ({ root, report }) => {
    await root(
      "export LC_ALL=C\nif rpm -q git >/dev/null; then dnf -y --refresh upgrade git; else dnf -y --refresh install git; fi",
      readDnfProgress(report),
    );
  },
};

const pacmanInstaller: GitInstaller = {
  source: null,
  asRoot: true,
  newestVersion: async () => undefined,
  install: async ({ root, report }) => {
    await root(
      "export LC_ALL=C\npacman -S --noconfirm git",
      readPacmanProgress(report),
    );
  },
};

export function readAptProgress(report: ReportProgress) {
  return (line: string) => {
    const [, kind, percent] =
      /^(dl|pm)status:[^:]*(?::[^:]*)??:([\d.]+):/.exec(line) ?? [];
    if (kind !== undefined)
      report({
        stage: kind === "dl" ? "Downloading" : "Installing",
        percent: countedPercent(Number(percent), 100),
      });
  };
}

export function readDnfProgress(report: ReportProgress) {
  let installing = false;
  return (line: string) => {
    if (/^Running transaction/.test(line)) installing = true;
    const [, done, total] =
      /^[[(] *(\d+)\/(\d+)[\])]/.exec(line) ??
      (installing ? /\s(\d+)\/(\d+)\s*$/.exec(line) : null) ??
      [];
    if (done !== undefined)
      report({
        stage: installing ? "Installing" : "Downloading",
        percent: countedPercent(Number(done), Number(total)),
      });
  };
}

export function readPacmanProgress(report: ReportProgress) {
  let total = 0;
  let downloaded = 0;
  let installed = 0;
  return (line: string) => {
    total = Number(/^Packages? \((\d+)\)/.exec(line)?.[1] ?? total);
    if (total === 0) return;
    if (/ downloading\.\.\.$/.test(line)) {
      downloaded += 1;
      report({
        stage: "Downloading",
        percent: countedPercent(downloaded, total),
      });
    } else if (/^(?:re)?installing .*\.\.\.$|^upgrading .*\.\.\.$/.test(line)) {
      installed += 1;
      report({
        stage: "Installing",
        percent: countedPercent(installed, total),
      });
    }
  };
}

function packageVersion(version: string | undefined) {
  return /^(?:\d+:)?(\d+(?:\.\d+)+)/.exec(version ?? "")?.[1];
}

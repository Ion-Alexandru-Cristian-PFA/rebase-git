import { describe, expect, it } from "vite-plus/test";
import type { GitInstallProgress } from "#contracts/git-installation/git-installation.contract.ts";
import {
  compareVersions,
  readGitVersion,
} from "#server/features/git-installation/git-installation.ts";
import type { ReportProgress } from "#server/features/git-installation/git-installer.ts";
import {
  readAptProgress,
  readDnfProgress,
  readPacmanProgress,
} from "#server/features/git-installation/linux-installers.ts";
import {
  commandLineToolsLabel,
  readSoftwareUpdateProgress,
} from "#server/features/git-installation/macos-installers.ts";

describe("installer progress", () => {
  it.each([
    [
      "apt",
      readAptProgress,
      [
        "Reading package lists...",
        "dlstatus:27:59.8384:Retrieving file 27 of 47",
        "pmstatus:dpkg-exec:0:Running dpkg",
        "pmstatus:git:42.5532:Unpacking git (amd64)",
        "pmstatus:libc6:amd64:81.2:Configuring libc6:amd64",
      ],
      ["Downloading 60", "Installing 0", "Installing 43", "Installing 81"],
    ],
    [
      "dnf 5",
      readDnfProgress,
      [
        "[60/80] openssh-clients-0:10.6p1-1.fc45 100% |   2.1 MiB/s | 830.4 KiB |  00m00s",
        "Running transaction",
        "[ 1/80] Verify package files            100% | 400.0   B/s |  87.0   B |  00m00s",
      ],
      ["Downloading 75", "Installing 1"],
    ],
    [
      "dnf 4",
      readDnfProgress,
      [
        "(3/4): git-core-2.47.3-1.el9_6.x86_64.rpm   11 MB/s | 4.7 MB     00:00",
        "Running transaction",
        "  Installing       : git-core-2.47.3-1.el9_6.x86_64                       1/4",
      ],
      ["Downloading 75", "Installing 25"],
    ],
    [
      "pacman",
      readPacmanProgress,
      [
        " core downloading...",
        "Package (2)           New Version  Net Change  Download Size",
        " git-2.98.0-1-x86_64 downloading...",
        "installing perl-error...",
        "upgrading git...",
      ],
      ["Downloading 50", "Installing 50", "Installing 100"],
    ],
    [
      "softwareupdate",
      readSoftwareUpdateProgress,
      [
        "Finding available software",
        "Downloading Command Line Tools for Xcode",
        "Downloading: 12.50%",
        "Installing Command Line Tools for Xcode",
      ],
      ["Downloading ?", "Downloading 13", "Installing ?"],
    ],
  ])("follows %s", (_, reader, lines, expected) => {
    expect(progressOf(reader, lines)).toEqual(expected);
  });
});

it("picks the newest Command Line Tools and never a macOS update", () => {
  const listing = [
    "* Label: macOS 27.3.1-26C91",
    "\tTitle: macOS 27.3.1, Version: 27.3.1, Size: 3023594KiB, Recommended: YES, Action: restart, ",
    "* Label: Command Line Tools for Xcode 27.10-27.10",
    "\tTitle: Command Line Tools for Xcode 27.10, Version: 27.10, Size: 900000KiB, Recommended: YES, ",
    "* Label: Command Line Tools for Xcode 27.9-27.9",
  ];

  expect(commandLineToolsLabel(listing.join("\n"))).toBe(
    "Command Line Tools for Xcode 27.10-27.10",
  );
  expect(commandLineToolsLabel(listing.slice(0, 2).join("\n"))).toBeUndefined();
});

it.each([
  ["git version 2.56.1\n", "2.56.1"],
  ["git version 2.50.1 (Apple Git-155)\n", "2.50.1"],
  ["git version 2.56.1.windows.1\n", "2.56.1"],
  ["git version 2.56.1.windows.2\n", "2.56.1.2"],
  ["git version 2.98.0.rc1\n", "2.98.0"],
  ["command not found", undefined],
])("reads the version in %j", (output, version) => {
  expect(readGitVersion(output)).toBe(version);
});

it("orders versions by number", () => {
  expect(compareVersions("2.9.0", "2.36")).toBeLessThan(0);
  expect(compareVersions("2.36", "2.36.0")).toBe(0);
  expect(compareVersions("2.56.1.2", "2.56.1")).toBeGreaterThan(0);
});

function progressOf(
  reader: (report: ReportProgress) => (line: string) => void,
  lines: readonly string[],
) {
  const reports: GitInstallProgress[] = [];
  const read = reader((progress) => reports.push(progress));
  for (const line of lines) read(line);
  return reports.map(({ stage, percent }) => `${stage} ${percent ?? "?"}`);
}

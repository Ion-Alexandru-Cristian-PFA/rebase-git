import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { GitInstallProgress } from "#contracts/git-installation/git-installation.contract.ts";
import {
  appleGit,
  isExecutable,
} from "#server/adapters/local-git/git-on-path.ts";
import {
  countedPercent,
  type FoundGit,
  type GitInstaller,
  installFailed,
  outputOf,
  type ReportProgress,
  runProcess,
} from "#server/features/git-installation/git-installer.ts";

const commandLineTools = "/Library/Developer/CommandLineTools";
const brewPrefixes = ["/opt/homebrew", "/usr/local"];
const formulaUrl = "https://formulae.brew.sh/api/formula/git.json";

export async function findMacInstaller(
  found: FoundGit | undefined,
): Promise<GitInstaller | undefined> {
  const file = found && (await realpath(found.path));
  for (const prefix of brewPrefixes) {
    const brew = join(prefix, "bin", "brew");
    if (
      (!found?.supported || file?.startsWith(`${prefix}/Cellar/git/`)) &&
      (await isExecutable(brew))
    )
      return homebrewInstaller(brew);
  }
  if (found === undefined) return commandLineToolsInstaller;
  if (found.path !== appleGit) return undefined;
  const { stdout } = await outputOf("xcode-select", ["-p"]);
  return stdout.trim() === commandLineTools
    ? commandLineToolsInstaller
    : undefined;
}

function homebrewInstaller(brew: string): GitInstaller {
  return {
    source: null,
    asRoot: false,
    newestVersion: async () => {
      const response = await fetch(formulaUrl, {
        signal: AbortSignal.timeout(30_000),
      });
      return z
        .object({ versions: z.object({ stable: z.string() }) })
        .parse(await response.json()).versions.stable;
    },
    install: async ({ report }) => {
      report({ stage: "Downloading", percent: null });
      const { exitCode, output } = await runProcess(brew, ["install", "git"], {
        environment: {
          HOMEBREW_NO_AUTO_UPDATE: undefined,
          HOMEBREW_NO_ENV_HINTS: "1",
          HOMEBREW_NO_INSTALL_UPGRADE: undefined,
          NONINTERACTIVE: "1",
        },
        onLine: (line) => {
          if (/^==> Pouring /.test(line))
            report({ stage: "Installing", percent: null });
        },
      });
      if (exitCode !== 0) throw installFailed(output);
    },
  };
}

const commandLineToolsInstaller: GitInstaller = {
  source: "CommandLineTools",
  asRoot: true,
  newestVersion: async () =>
    /Label: Command Line Tools/.test(
      (await outputOf("softwareupdate", ["-l"])).stdout,
    )
      ? null
      : undefined,
  install: ({ root, report }) =>
    root(installCommandLineTools, readSoftwareUpdateProgress(report)),
};

const installCommandLineTools = `
listed=/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress
trap 'rm -f "$listed"' EXIT
touch "$listed"
label=$(softwareupdate -l |
  sed -n 's/^ *\\* Label: \\(Command Line Tools.*[^ ]\\) *$/\\1/p' |
  awk '{ version = $0; sub(/.*[ -]/, "", version); print version "\\t" $0 }' |
  sort -V | tail -n 1 | cut -f 2-)
if [ -z "$label" ]; then
  echo "Apple has no Command Line Tools for this Mac."
  exit 1
fi
softwareupdate -i "$label" --verbose || exit
xcode-select --switch ${commandLineTools}
`;

export function readSoftwareUpdateProgress(report: ReportProgress) {
  let stage: GitInstallProgress["stage"] | undefined;
  return (line: string) => {
    if (/^Downloading\b/.test(line)) stage = "Downloading";
    else if (/^Installing\b/.test(line)) stage = "Installing";
    else if (!/^Progress\b/.test(line)) return;
    if (stage === undefined) return;
    const percent = /([\d.]+)%/.exec(line)?.[1];
    report({
      stage,
      percent:
        percent === undefined ? null : countedPercent(Number(percent), 100),
    });
  };
}

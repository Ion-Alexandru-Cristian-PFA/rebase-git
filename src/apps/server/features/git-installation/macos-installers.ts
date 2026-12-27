import { dirname } from "node:path";
import { z } from "zod";
import {
  countedPercent,
  type GitInstaller,
  installFailed,
  outputOf,
  type ReportProgress,
  runProcess,
} from "#server/features/git-installation/git-installer.ts";
import { isExecutable } from "#server/features/git-installation/git-on-path.ts";

const appleGit = "/usr/bin/git";
const commandLineTools = "/Library/Developer/CommandLineTools";
const brewCommands = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"];
const formulaUrl = "https://formulae.brew.sh/api/formula/git.json";
const listCommandLineTools =
  "/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress";

export async function isApplePlaceholder(git: string) {
  return (
    process.platform === "darwin" &&
    git === appleGit &&
    (await runProcess("xcode-select", ["-p"])).exitCode !== 0
  );
}

export async function findMacInstaller(
  usableGit: string | undefined,
): Promise<GitInstaller | undefined> {
  if (usableGit === appleGit) {
    const { stdout } = await outputOf("xcode-select", ["-p"]);
    return stdout.trim() === commandLineTools
      ? commandLineToolsInstaller
      : undefined;
  }
  for (const brew of brewCommands)
    if (
      (usableGit === undefined || dirname(usableGit) === dirname(brew)) &&
      (await isExecutable(brew))
    )
      return homebrewInstaller(brew);
  return usableGit === undefined ? commandLineToolsInstaller : undefined;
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
      const installed = await runProcess(brew, ["list", "--versions", "git"]);
      const { exitCode, output } = await runProcess(
        brew,
        [installed.exitCode === 0 ? "upgrade" : "install", "git"],
        {
          environment: { HOMEBREW_NO_ENV_HINTS: "1", NONINTERACTIVE: "1" },
          onLine: (line) => {
            if (/^==> Pouring /.test(line))
              report({ stage: "Installing", percent: null });
          },
        },
      );
      if (exitCode !== 0) throw installFailed(output);
    },
  };
}

const commandLineToolsInstaller: GitInstaller = {
  source: "CommandLineTools",
  asRoot: true,
  newestVersion: async () =>
    commandLineToolsLabel((await outputOf("softwareupdate", ["-l"])).stdout) ===
    undefined
      ? undefined
      : null,
  install: async ({ present, root, report }) => {
    await root(
      present ? "true" : `touch ${listCommandLineTools}`,
      () => undefined,
    );
    try {
      const { stdout } = await outputOf("softwareupdate", ["-l"]);
      const label = commandLineToolsLabel(stdout);
      if (label === undefined)
        throw installFailed("Apple has no Command Line Tools for this Mac.");
      await root(
        [
          `softwareupdate -i '${label.replaceAll("'", `'\\''`)}' --verbose || exit`,
          ...(present ? [] : [`xcode-select --switch ${commandLineTools}`]),
        ].join("\n"),
        readSoftwareUpdateProgress(report),
      );
    } finally {
      if (!present)
        await root(`rm -f ${listCommandLineTools}`, () => undefined);
    }
  },
};

export function commandLineToolsLabel(listing: string) {
  return listing
    .split("\n")
    .flatMap(
      (line) =>
        /^ *\* (?:Label: )?(Command Line Tools.*?) *$/.exec(line)?.[1] ?? [],
    )
    .toSorted((left, right) =>
      left.localeCompare(right, "en", { numeric: true }),
    )
    .at(-1);
}

export function readSoftwareUpdateProgress(report: ReportProgress) {
  return (line: string) => {
    const [, stage, percent] =
      /^(Downloading|Installing)\b(?:.*?([\d.]+)%)?/.exec(line) ?? [];
    if (stage === "Downloading" || stage === "Installing")
      report({
        stage,
        percent:
          percent === undefined ? null : countedPercent(Number(percent), 100),
      });
  };
}

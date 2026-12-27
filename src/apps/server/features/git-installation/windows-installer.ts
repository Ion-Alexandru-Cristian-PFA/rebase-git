import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { windowsGitDirectories } from "#server/adapters/local-git/git-on-path.ts";
import {
  countedPercent,
  type FoundGit,
  type GitInstaller,
  installFailed,
  type ReportProgress,
  runProcess,
} from "#server/features/git-installation/git-installer.ts";

const latestReleaseUrl =
  "https://api.github.com/repos/git-for-windows/git/releases/latest";
const downloadDeadlineMilliseconds = 30 * 60_000;
const setupArguments =
  "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCANCEL /SP-";

const Release = z.object({
  tag_name: z.string(),
  assets: z.array(
    z.object({
      name: z.string(),
      size: z.number(),
      digest: z.string().nullable(),
      browser_download_url: z.url(),
    }),
  ),
});

export function findWindowsInstaller(
  found: FoundGit | undefined,
): GitInstaller | undefined {
  const directory = found && dirname(found.path).toLowerCase();
  if (directory === windowsGitDirectories.user.toLowerCase())
    return windowsInstaller("Open");
  return !found?.supported ||
    directory === windowsGitDirectories.everyone.toLowerCase()
    ? windowsInstaller("RunAs")
    : undefined;
}

function windowsInstaller(verb: "RunAs" | "Open"): GitInstaller {
  return {
    source: null,
    asRoot: false,
    newestVersion: async () => (await latestRelease()).tag_name.slice(1),
    install: async ({ report }) => {
      report({ stage: "Downloading", percent: 0 });
      const directory = await mkdtemp(join(tmpdir(), "rebase-git-")).catch(
        () => {
          throw installFailed("Couldn't create a temporary folder.");
        },
      );
      try {
        const setup = join(directory, "git-setup.exe");
        await downloadSetup(setup, report);
        report({ stage: "Installing", percent: null });
        await runSetup(setup, verb);
      } finally {
        await rm(directory, {
          force: true,
          recursive: true,
          maxRetries: 5,
        }).catch(() => undefined);
      }
    },
  };
}

async function runSetup(setup: string, verb: string) {
  const { exitCode, output } = await runProcess(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", setupScript],
    {
      environment: {
        PSModulePath: undefined,
        REBASE_GIT_SETUP: setup,
        REBASE_GIT_SETUP_VERB: verb,
      },
    },
  );
  if (exitCode !== 0)
    throw installFailed(
      output ||
        `Git's installer stopped with code ${exitCode}. Close the programs that use Git and try again.`,
    );
}

const setupScript = [
  "$ErrorActionPreference = 'Stop'",
  `try { $setup = Start-Process -FilePath $env:REBASE_GIT_SETUP -ArgumentList '${setupArguments}' -Verb $env:REBASE_GIT_SETUP_VERB -Wait -PassThru }`,
  "catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }",
  "exit $setup.ExitCode",
].join("\n");

async function downloadSetup(target: string, report: ReportProgress) {
  const { assets } = await latestRelease().catch(() => {
    throw downloadFailed();
  });
  const suffix = process.arch === "arm64" ? "-arm64.exe" : "-64-bit.exe";
  const asset = assets.find(
    ({ name }) => name.startsWith("Git-") && name.endsWith(suffix),
  );
  if (asset === undefined)
    throw installFailed("Git has no installer for this computer.");
  const hash = createHash("sha256");
  let received = 0;
  await fetch(asset.browser_download_url, {
    signal: AbortSignal.timeout(downloadDeadlineMilliseconds),
  })
    .then(async ({ ok, body }) => {
      if (!ok || body === null) throw downloadFailed();
      await writeFile(
        target,
        (async function* () {
          for await (const chunk of body) {
            hash.update(chunk);
            yield chunk;
            received += chunk.length;
            report({
              stage: "Downloading",
              percent: countedPercent(received, asset.size),
            });
          }
        })(),
        { flag: "wx" },
      );
    })
    .catch(() => {
      throw downloadFailed();
    });
  if (`sha256:${hash.digest("hex")}` !== asset.digest)
    throw installFailed("The downloaded installer is damaged. Try again.");
}

const downloadFailed = () =>
  installFailed("Couldn't download Git. Check your connection and try again.");

async function latestRelease() {
  const response = await fetch(latestReleaseUrl, {
    signal: AbortSignal.timeout(30_000),
  });
  return Release.parse(await response.json());
}

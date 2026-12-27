import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/websocket";
import { inc } from "semver";
import { CliUpdatesApi } from "#contracts/cli-updates/cli-updates.contract.ts";
import {
  environmentLivePath,
  environmentSubprotocol,
} from "#contracts/environment-connection/environment-rpc.contract.ts";
import { exchangeEnvironmentPairing } from "#desktop/app/desktop-application.ts";
import {
  releaseArchiveName,
  tarCommand,
} from "#server/features/cli-updates/releases.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

interface UserPath {
  readonly kind: string;
  readonly value: string;
}

interface CommandOutput {
  readonly code: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

const windows = process.platform === "win32";
const packageMetadata = JSON.parse(await readFile("package.json", "utf8")) as {
  readonly version: string;
};
const version = process.env.RELEASE_VERSION ?? packageMetadata.version;
const onNightly = version.includes("-nightly.");
const nextPatch = inc(version, "patch") ?? "";
const stable = onNightly ? "0.0.1" : nextPatch;
const nightly = `${onNightly ? inc(nextPatch, "patch") : "0.0.1"}-nightly.20261201.1`;
const [updateVersion, otherChannel, olderVersion] = onNightly
  ? [nightly, "stable", stable]
  : [stable, "nightly", nightly];
const brokenVersion = inc(nextPatch, "minor") ?? "";
const archive = await readFile(
  resolve(process.argv[2] ?? "release", releaseArchiveName(version)),
);
const root = await mkdtemp(join(tmpdir(), "rebase archive șț "));
const home = join(root, "home");
const versions = join(home, ".rebase", "runtime", "versions");
const launcher = windows
  ? join(home, ".rebase", "bin", "rebase.cmd")
  : join(home, ".local", "bin", "rebase");
const release = await serveRelease();
const { PSModulePath: _pwshModules, ...inherited } = process.env;
const environment = {
  ...inherited,
  BROWSER: "none",
  HOME: home,
  REBASE_RELEASE_BASE_URL: release.url,
  USERPROFILE: home,
  XDG_CONFIG_HOME: join(home, ".config"),
  ZDOTDIR: home,
};
const userPath = windows ? await readUserPath() : undefined;
const variableEntry = "%SystemRoot%\\rebase-smoke";

try {
  await installIntoUserPath("ExpandString");
  await verifyTerminal(join(versions, version));
  expect(
    (await readdir(join(versions, version, "process-monitor"))).join(),
    `${process.platform}-${process.arch}`,
    "process monitors",
  );
  expectOutput(await rebase(["--version"]), 0, `Rebase ${version}`);
  expectOutput(await rebase(["status"]), 1, "Rebase is not running.");
  const original = await readFile(launcher, "utf8");
  expect(
    (await install(brokenVersion)).code !== 0,
    true,
    "broken install rejected",
  );
  expect(
    await readFile(launcher, "utf8"),
    original,
    "launcher after failed install",
  );
  expectOutput(await rebase(["update", "--version", brokenVersion]), 1, "");
  expect(
    await readFile(launcher, "utf8"),
    original,
    "launcher after failed update",
  );

  const port = new URL(release.url).port;
  const origin = `http://[::1]:${port}`;
  const opened = await rebase([
    "open",
    "--host",
    "::1",
    "--port",
    port,
    "--no-browser",
  ]);
  expectOutput(opened, 0, `Pairing URL: ${origin}/pair#`);
  const entry = await fetch(`${origin}/pair`);
  expect(entry.status, 200, "browser entry status");
  const started = await rebase(["status"]);
  expectOutput(started, 0, `Rebase ${version} is running.`);
  expectOutput(started, 0, `URL: ${origin}`);
  await installIntoUserPath("String");
  expect(
    processId(await rebase(["status"])),
    processId(started),
    "reinstall keeps the running server",
  );

  await mkdir(join(versions, `.${version}-interrupted`));
  await updateFromTheApp(origin, opened);
  const reopened = await rebase(["status"]);
  expectOutput(reopened, 0, `URL: ${origin}`);
  expect(
    processId(reopened) !== processId(started),
    true,
    "updating from the app restarted the server",
  );
  expect(
    (await readFile(launcher, "utf8")).includes(updateVersion),
    true,
    "launcher points at the update",
  );
  expect(
    (await readdir(versions)).sort().join(),
    [version, updateVersion].sort().join(),
    "installed versions",
  );

  const updated = await rebase(["update"]);
  expectOutput(updated, 0, `Updated Rebase to ${updateVersion}.`);
  expectOutput(updated, 0, `Restarted Rebase at ${origin}`);
  const restarted = await rebase(["status"]);
  expectOutput(restarted, 0, "is running.");
  expectOutput(
    await rebase(["open", "--no-browser"]),
    0,
    `Pairing URL: ${origin}/pair#`,
  );
  expect(
    processId(restarted) !== processId(reopened),
    true,
    "the update restarted the server",
  );

  expectOutput(await rebase(["stop"]), 0, "Stopped Rebase");
  expectOutput(await rebase(["status"]), 1, "Rebase is not running.");
  await expectUpdateRejected(["--channel", "beta"], "--channel must be");
  await expectUpdateRejected(
    ["--channel", otherChannel, "--version", olderVersion],
    "Use either --channel or --version",
  );
  expectOutput(
    await rebase(["update", "--channel", otherChannel]),
    0,
    `Updated Rebase to ${olderVersion}.`,
  );
  expect(
    (await readFile(launcher, "utf8")).includes(olderVersion),
    true,
    "launcher points at the other channel",
  );
  await mkdir(join(versions, `.${version}-interrupted`));
  expectOutput(await install(), 0, `Installed Rebase ${stable}.`);
  expectOutput(
    await install(undefined, "nightly"),
    0,
    `Installed Rebase ${nightly}.`,
  );
  expect(
    (await readdir(versions)).sort().join(),
    [stable, nightly].sort().join(),
    "installer keeps just the previous release",
  );
} finally {
  await rebase(["stop"]).catch(() => undefined);
  release.server.close();
  if (windows) await writeUserPath(userPath);
  await removeTemporaryDirectory(root);
}

async function updateFromTheApp(origin: string, opened: CommandOutput) {
  const pairingUrl = opened.stdout.match(/^Pairing URL: (\S+)$/m)?.[1] ?? "";
  const { credential } = await exchangeEnvironmentPairing(origin, {
    label: "Smoke",
    pairingMaterial: new URL(pairingUrl).hash.slice(1),
  });
  const socket = new WebSocket(
    `${origin.replace("http", "ws")}${environmentLivePath}`,
    [environmentSubprotocol, credential],
  );
  const closed = once(socket, "close");
  const client = createORPCClient<
    Record<string, (input?: unknown) => Promise<unknown>>
  >(new RPCLink({ websocket: socket }));
  const deadline = Date.now() + 60_000;
  let offered: string | undefined;
  while (offered === undefined && Date.now() < deadline)
    offered = CliUpdatesApi.read.success.parse(
      await client[CliUpdatesApi.read._tag]?.(),
    )?.version;
  expect(offered, updateVersion, "update offered in the app");
  await Promise.race([
    closed,
    client[CliUpdatesApi.install._tag]?.({ version: offered }),
  ]);
  while ((await rebase(["status"])).code !== 0)
    if (Date.now() > deadline)
      throw new Error("The server did not come back after the update.");
}

async function installIntoUserPath(kind: string) {
  if (windows)
    await writeUserPath({
      kind,
      value: [variableEntry, userPath?.value].filter(Boolean).join(";"),
    });
  expectOutput(await install(version), 0, `Installed Rebase ${version}.`);
  if (!windows) return;
  const installed = await readUserPath();
  const entries = installed?.value.split(";");
  expect(installed?.kind, kind, "PATH registry kind");
  expect(entries?.[0], variableEntry, "variable kept in PATH");
  expect(entries?.at(-1), dirname(launcher), "command directory in PATH");
}

async function install(requested?: string, channel?: string) {
  const installEnvironment = {
    ...environment,
    REBASE_VERSION: requested,
    REBASE_CHANNEL: channel,
  };
  return windows
    ? await run(
        "powershell.exe",
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          resolve("packaging/install/install.ps1"),
        ],
        installEnvironment,
      )
    : await run(
        "sh",
        [resolve("packaging/install/install.sh")],
        installEnvironment,
      );
}

async function verifyTerminal(versionDirectory: string) {
  const output = await run(
    join(versionDirectory, windows ? "node.exe" : "node"),
    [
      "-e",
      [
        'const shell = process.platform === "win32" ? process.env.ComSpec : "/bin/sh";',
        'const terminal = require("@lydell/node-pty").spawn(shell, [], { cols: 80, rows: 24 });',
        "terminal.onExit(() => process.exit(0));",
        'terminal.write("exit\\r");',
      ].join("\n"),
    ],
    environment,
    versionDirectory,
  );
  expectOutput(output, 0, "");
}

function rebase(arguments_: readonly string[]) {
  return windows
    ? run(
        process.env.ComSpec ?? "cmd.exe",
        ["/d", "/c", "rebase.cmd", ...arguments_],
        environment,
        dirname(launcher),
      )
    : run(launcher, arguments_, environment);
}

async function serveRelease() {
  const files = new Map<string, Buffer>();
  const broken = releaseArchiveName(brokenVersion);
  await copyFile("LICENSE", join(root, "LICENSE"));
  expectOutput(
    await run(
      tarCommand(),
      [windows ? "-acf" : "-czf", broken, "LICENSE"],
      process.env,
    ),
    0,
    "",
  );
  for (const releaseVersion of [version, stable, nightly, brokenVersion]) {
    const contents =
      releaseVersion === brokenVersion
        ? await readFile(join(root, broken))
        : archive;
    const checksum = createHash("sha256").update(contents).digest("hex");
    const name = releaseArchiveName(releaseVersion);
    files.set(`/download/v${releaseVersion}/${name}`, contents);
    files.set(
      `/download/v${releaseVersion}/SHA256SUMS`,
      Buffer.from(`${checksum}  ${name}\n`),
    );
  }
  const server = createServer((request, response) => {
    if (request.url === "/releases?per_page=20") {
      const entries = [
        { tag_name: `v${stable}` },
        { tag_name: "v1.0.0-beta.1" },
        { tag_name: `v${nightly}` },
        { tag_name: "v0.0.1-nightly.20261130.1" },
      ];
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(entries));
      return;
    }
    if (request.url === "/latest") {
      response.writeHead(302, { location: `${url}/tag/v${stable}` }).end();
      return;
    }
    const file = files.get(request.url ?? "");
    if (request.url?.startsWith("/tag/")) response.writeHead(200).end();
    else if (file === undefined) response.writeHead(404).end();
    else response.writeHead(200).end(file);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("The release server has no TCP address.");
  const url = `http://127.0.0.1:${address.port}`;
  return { server, url };
}

async function readUserPath() {
  const encoded = await powershell(`
    $environment = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    if ($environment.GetValueNames() -contains 'Path') {
      $path = @{
        kind = $environment.GetValueKind('Path').ToString()
        value = $environment.GetValue('Path', $null, 'DoNotExpandEnvironmentNames')
      }
      [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $path)))
    }
  `);
  return encoded === ""
    ? undefined
    : (JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as UserPath);
}

async function writeUserPath(path: UserPath | undefined) {
  await powershell(
    `
    $environment = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    if ($env:REBASE_USER_PATH_KIND) {
      $environment.SetValue('Path', [string]$env:REBASE_USER_PATH, $env:REBASE_USER_PATH_KIND)
    } else {
      $environment.DeleteValue('Path', $false)
    }
  `,
    {
      REBASE_USER_PATH: path?.value,
      REBASE_USER_PATH_KIND: path?.kind,
    },
  );
}

async function powershell(script: string, variables: NodeJS.ProcessEnv = {}) {
  const output = await run(
    "powershell.exe",
    ["-NoProfile", "-Command", `$ErrorActionPreference = 'Stop'\n${script}`],
    { ...inherited, ...variables },
  );
  expectOutput(output, 0, "");
  return output.stdout.trim();
}

async function expectUpdateRejected(options: readonly string[], text: string) {
  const { code, stderr } = await rebase(["update", ...options]);
  expect(code, 1, "rejected update exit code");
  expect(stderr.includes(text), true, `rejected update message: ${stderr}`);
}

function processId(output: CommandOutput) {
  return output.stdout.match(/^PID: (\d+)$/m)?.[1];
}

function expectOutput(output: CommandOutput, code: number, text: string) {
  if (output.code !== code || !output.stdout.includes(text)) {
    throw new Error(
      `Expected exit ${code} and "${text}", got exit ${output.code}:\n${output.stdout}${output.stderr}`,
    );
  }
}

function expect(actual: unknown, expected: unknown, what: string) {
  if (actual !== expected)
    throw new Error(`Unexpected ${what}: ${actual}, expected ${expected}.`);
}

function run(
  command: string,
  arguments_: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd = root,
) {
  return new Promise<CommandOutput>((resolveRun, rejectRun) => {
    const child = spawn(command, arguments_, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let stdout = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.once("error", rejectRun);
    child.once("close", (code) => resolveRun({ code, stderr, stdout }));
  });
}

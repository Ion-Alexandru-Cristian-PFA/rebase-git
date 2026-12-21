#!/usr/bin/env node

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { environmentProtocol } from "#contracts/environment-connection/environment-rpc.contract.ts";
import { productVersion } from "#server/app/runtime/product-version.ts";
import { dataDirectoryInUse } from "#server/app/runtime/runtime-marker.ts";
import { resolveHostAddress } from "#server/app/server/host-address.ts";
import { startEnvironmentServer } from "#server/app/server/serve-environment.ts";
import {
  browserOrigin,
  findRunningServer,
  openServer,
  type ServerAddress,
  type ServerReady,
  serverLogPath,
  stopServer,
} from "#server/cli/background-server.ts";
import { openDefaultBrowser } from "#server/cli/default-browser.ts";
import { updateInstallation } from "#server/cli/self-update.ts";
import { errorMessage } from "#server/error-inspection.ts";

const usage = `Usage: rebase [command] [options]

Commands:
  open      Start or reuse the background server and open the browser (default)
              --no-browser   Print a fresh pairing URL without opening a browser
  .         Open the current repository in the browser
  serve     Run the server in the foreground
  stop      Stop the background server
  status    Show the server URL and PID (exit 1 if stopped)
  update    Update an install made with install.sh or install.ps1
              --version <version>

Options for open and serve:
  --host <ip-address|lan|tailscale>   Listen on this address (default: loopback)
  --port <1-65535>                    Listen on this port (default: automatic)

Environment:
  BROWSER=none               Print the pairing URL without opening a browser
  REBASE_RELEASE_BASE_URL    Download releases from this mirror instead of GitHub`;

async function runCli(arguments_: string[]) {
  if (arguments_.includes("--help") || arguments_.includes("-h")) {
    process.stdout.write(`${usage}\n`);
    return 0;
  }
  if (arguments_[0] === "--version" || arguments_[0] === "-v") {
    process.stdout.write(`${versionOutput()}\n`);
    return 0;
  }

  const [command = "open", ...options] = arguments_;
  try {
    return await runCommand(command, options);
  } catch (error) {
    process.stderr.write(`rebase ${command} failed: ${errorMessage(error)}\n`);
    return 1;
  }
}

const listenOptions = {
  host: { type: "string" },
  port: { type: "string" },
} as const;

async function runCommand(command: string, args: string[]) {
  const home = homedir();
  const directory = process.cwd();
  process.chdir(home);
  switch (command) {
    case ".":
      parseArgs({ args });
      await open(home, {}, false, directory);
      return 0;
    case "open": {
      const { values } = parseArgs({
        args,
        options: { ...listenOptions, "no-browser": { type: "boolean" } },
      });
      await open(home, address(values), values["no-browser"] ?? false);
      return 0;
    }
    case "serve": {
      const { values } = parseArgs({ args, options: listenOptions });
      await serve(home, address(values));
      return 0;
    }
    case "stop":
      parseArgs({ args });
      return stop(home);
    case "status":
      parseArgs({ args });
      return status(home);
    case "update": {
      const { values } = parseArgs({
        args,
        options: { version: { type: "string" } },
      });
      await updateInstallation(home, productVersion(), values.version);
      return 0;
    }
    default:
      throw new Error(usage);
  }
}

function address({
  host,
  port,
}: {
  host?: string;
  port?: string;
}): ServerAddress {
  return {
    ...(host === undefined ? {} : { host: resolveHostAddress(host) }),
    ...(port === undefined ? {} : { port: parsePort(port) }),
  };
}

function parsePort(value: string) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `Port must be an integer between 1 and 65535. Found "${value}".`,
    );
  }
  return port;
}

async function open(
  home: string,
  address: ServerAddress,
  noBrowser: boolean,
  repositoryPath?: string,
) {
  const ready = await openServer(
    home,
    async () => ({
      command: process.execPath,
      arguments: [fileURLToPath(import.meta.url)],
    }),
    { client: "browser", repositoryPath },
    address,
  );
  if (ready.outdatedVersion !== undefined)
    process.stderr.write(
      `Warning: Rebase ${ready.outdatedVersion} is still running and may have open terminals or Git work. Finish them, then run rebase stop and reopen Rebase to use ${productVersion()}.\n`,
    );
  writeReady(ready);
  if (!noBrowser)
    await openDefaultBrowser(ready.pairingUrl, new AbortController().signal);
}

async function serve(home: string, address: ServerAddress) {
  const running = await findRunningServer(home);
  if (running !== undefined)
    throw new Error(
      `The data directory is already in use by Rebase (PID ${running.pid}). Run rebase stop before starting another server.`,
    );
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const server = await startEnvironmentServer({
      browserAssetsRoot: resolveBrowserAssetsRoot(),
      home,
      ...address,
      requestShutdown: stop,
    }).catch(reportStartFailure);
    try {
      if (shutdown.signal.aborted) return;
      if (process.send) {
        process.send("ready");
        await aborted(shutdown.signal);
        return;
      }
      const origin =
        address.host === undefined
          ? `http://localhost:${server.port}`
          : server.origin;
      const ready: ServerReady = {
        origin,
        pairingUrl: server.createPairingUrl().replace(server.origin, origin),
      };
      writeReady(ready);
      void openDefaultBrowser(ready.pairingUrl, shutdown.signal);
      await aborted(shutdown.signal);
    } finally {
      await server.close();
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

async function reportStartFailure(error: unknown): Promise<never> {
  const message = errorMessage(error);
  if (process.connected && message !== dataDirectoryInUse)
    await new Promise((sent) =>
      process.send?.(message, undefined, undefined, sent),
    );
  throw error;
}

async function stop(home: string) {
  const stopped = await stopServer(home);
  switch (stopped.state) {
    case "not-running":
      process.stdout.write("Rebase is not running.\n");
      return 0;
    case "stopped":
      process.stdout.write(`Stopped Rebase (PID ${stopped.marker.pid}).\n`);
      return 0;
    case "desktop":
      process.stdout.write(
        `The Rebase desktop app is running the server (PID ${stopped.marker.pid}). Quit the desktop app to stop it.\n`,
      );
      return 1;
  }
}

async function status(home: string) {
  const running = await findRunningServer(home);
  if (running === undefined) {
    process.stdout.write("Rebase is not running.\n");
    return 1;
  }
  process.stdout.write(
    [
      `Rebase ${running.version} is running.`,
      `URL: ${browserOrigin(running)}`,
      `PID: ${running.pid}`,
      `Log: ${serverLogPath(home)}`,
      "",
    ].join("\n"),
  );
  return 0;
}

function writeReady(ready: ServerReady) {
  process.stdout.write(`Listening URL: ${ready.origin}\n`);
  process.stdout.write(`Pairing URL: ${ready.pairingUrl}\n`);
}

function aborted(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

function resolveBrowserAssetsRoot() {
  const candidates = [
    new URL("./web", import.meta.url),
    new URL("../web/dist/web", import.meta.url),
  ];
  const root = candidates.find((candidate) => existsSync(candidate));
  if (root === undefined) {
    throw new Error(
      "Browser assets are missing. Reinstall Rebase or rebuild the web client.",
    );
  }
  return fileURLToPath(root);
}

function versionOutput() {
  return [
    `Rebase ${productVersion()}`,
    `Environment protocol ${environmentProtocol}`,
  ].join("\n");
}

process.exitCode = await runCli(process.argv.slice(2));

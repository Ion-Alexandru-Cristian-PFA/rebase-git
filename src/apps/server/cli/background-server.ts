import { type ChildProcess, spawn } from "node:child_process";
import { watch } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { lt } from "semver";
import {
  EnvironmentLocalPairing,
  environmentIdleShutdownPath,
  environmentLocalPairingPath,
  environmentShutdownPath,
  type LocalPairingRequest,
} from "#contracts/environment-authorization/environment-authorization.contract.ts";
import { environmentProtocol } from "#contracts/environment-connection/environment-rpc.contract.ts";
import { productVersion } from "#server/app/runtime/product-version.ts";
import {
  type RuntimeMarker,
  readRuntimeMarker,
} from "#server/app/runtime/runtime-marker.ts";
import { environmentPaths } from "#server/persistence/storage/environment-paths.ts";

export interface ServerReady {
  readonly origin: string;
  readonly pairingUrl: string;
  readonly outdatedVersion?: string;
}

export type StopResult =
  | { readonly state: "not-running" }
  | { readonly state: "stopped" | "desktop"; readonly marker: RuntimeMarker };

type UpdateStopResult =
  | StopResult
  | { readonly state: "foreground"; readonly marker: RuntimeMarker };

export interface ServerAddress {
  readonly host?: string;
  readonly port?: number;
}

export interface ServerLaunch {
  readonly command: string;
  readonly arguments: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
}

const startDeadlineMilliseconds = 20_000;
const stopDeadlineMilliseconds = 20_000;
const updateStopDeadlineMilliseconds = 10 * 60_000;
const requestDeadlineMilliseconds = 5_000;

export function serverLogPath(home: string) {
  return join(home, ".rebase", "logs", "server.log");
}

export function browserOrigin(marker: RuntimeMarker) {
  return marker.host === "127.0.0.1"
    ? `http://localhost:${marker.port}`
    : marker.origin;
}

export async function findRunningServer(home: string) {
  const marker = await readRuntimeMarker(markerPath(home));
  if (marker === undefined || !isProcessAlive(marker.pid)) return undefined;
  return (await answers(controlOrigin(marker))) ? marker : undefined;
}

export async function serverCrashed(home: string) {
  const marker = await readRuntimeMarker(markerPath(home));
  return marker !== undefined && !isProcessAlive(marker.pid);
}

export async function openServer(
  home: string,
  launch: () => Promise<ServerLaunch>,
  request: LocalPairingRequest,
  address: ServerAddress = {},
): Promise<ServerReady> {
  const marker = await reachServer(home, launch, address);
  const response = await controlRequest(
    marker,
    environmentLocalPairingPath,
    request,
  );
  assertAccepted(marker, response);
  const { pairingUrl } = EnvironmentLocalPairing.parse(await response.json());
  const origin = browserOrigin(marker);
  return {
    origin,
    pairingUrl: pairingUrl.replace(marker.origin, origin),
    ...(isOutdated(marker) && { outdatedVersion: marker.version }),
  };
}

export async function reachServer(
  home: string,
  launch: () => Promise<ServerLaunch>,
  address: ServerAddress = {},
) {
  const found = await findRunningServer(home);
  const running =
    found && isOutdated(found) ? await stopIdleServer(home, found) : found;
  const marker =
    running ??
    (await startServer(home, await launch(), {
      ...(found && { host: found.host, port: found.port }),
      ...address,
    }));
  if (
    (address.host !== undefined && address.host !== marker.host) ||
    (address.port !== undefined && address.port !== marker.port)
  )
    throw new Error(
      `Rebase is already listening at ${browserOrigin(marker)}. Run rebase stop before changing the host or port.`,
    );
  requireCompatible(marker);
  return marker;
}

function isOutdated(marker: RuntimeMarker) {
  return lt(marker.version, productVersion());
}

function requireCompatible(marker: RuntimeMarker) {
  if (marker.protocol !== environmentProtocol)
    throw new Error(
      `Rebase ${marker.version} (PID ${marker.pid}) is incompatible with this client. Finish any terminal jobs, run rebase stop, then reopen Rebase.`,
    );
}

export async function startServer(
  home: string,
  launch: ServerLaunch,
  address: ServerAddress,
) {
  const args = [...launch.arguments, "serve"];
  if (address.host) args.push("--host", address.host);
  if (address.port) args.push("--port", String(address.port));
  const deadline = Date.now() + startDeadlineMilliseconds;
  const logPath = serverLogPath(home);
  await mkdir(dirname(logPath), { recursive: true });
  const log = await open(logPath, "a", 0o600);
  let refusal: string | undefined;
  try {
    const server = spawn(launch.command, args, {
      cwd: home,
      detached: true,
      env: { ...process.env, ...launch.env },
      stdio: ["ignore", log.fd, log.fd, "ipc"],
      windowsHide: true,
    });
    server.on("message", (message) => {
      if (message !== "ready") refusal = String(message);
    });
    await untilReady(server);
    const marker = await readRuntimeMarker(markerPath(home));
    if (marker !== undefined) return marker;
    throw new Error("Missing runtime marker.");
  } catch (cause) {
    const running =
      refusal === undefined
        ? await untilMarker(home, deadline - Date.now(), () =>
            findRunningServer(home),
          )
        : undefined;
    if (running !== undefined) return running;
    throw new Error(
      ["Rebase could not start.", refusal, `See ${logPath}.`]
        .filter(Boolean)
        .join(" "),
      { cause },
    );
  } finally {
    await log.close();
  }
}

export function stopServer(home: string): Promise<StopResult>;
export function stopServer(
  home: string,
  reason: "update",
): Promise<UpdateStopResult>;
export async function stopServer(
  home: string,
  reason: "stop" | "update" = "stop",
): Promise<UpdateStopResult> {
  const marker = await findRunningServer(home);
  if (marker === undefined) return { state: "not-running" };
  if (reason === "update") {
    if (marker.foreground) return { state: "foreground", marker };
    requireCompatible(marker);
  }
  const response = await controlRequest(marker, environmentShutdownPath);
  if (response.status === 404) return { state: "desktop", marker };
  assertAccepted(marker, response);
  await untilStopped(
    home,
    marker,
    reason === "update"
      ? updateStopDeadlineMilliseconds
      : stopDeadlineMilliseconds,
  );
  return { state: "stopped", marker };
}

async function stopIdleServer(home: string, marker: RuntimeMarker) {
  const response = await controlRequest(
    marker,
    environmentIdleShutdownPath,
  ).catch(() => undefined);
  if (response === undefined || response.status === 401) {
    const running = await findRunningServer(home);
    if (running !== undefined) return running;
  } else if (!response.ok) return marker;
  await untilStopped(home, marker);
  return undefined;
}

async function untilStopped(
  home: string,
  marker: RuntimeMarker,
  deadlineMilliseconds = stopDeadlineMilliseconds,
) {
  const stopped = await untilMarker(home, deadlineMilliseconds, async () =>
    (await readRuntimeMarker(markerPath(home)))?.pid !== marker.pid ||
    !isProcessAlive(marker.pid)
      ? true
      : undefined,
  );
  if (stopped === undefined)
    throw new Error(`Rebase (PID ${marker.pid}) did not stop in time.`);
}

function controlOrigin(marker: RuntimeMarker) {
  return marker.controlPort === undefined
    ? marker.origin
    : `http://127.0.0.1:${marker.controlPort}`;
}

export function controlUrl(marker: RuntimeMarker, path: string) {
  if (
    marker.controlPort === undefined &&
    marker.origin !== `http://127.0.0.1:${marker.port}` &&
    marker.origin !== `http://[::1]:${marker.port}`
  )
    throw new Error(
      `Rebase (PID ${marker.pid}) is listening on ${marker.host}. Stop it in its terminal before opening a local server.`,
    );
  return `${controlOrigin(marker)}${path}`;
}

function controlRequest(
  marker: RuntimeMarker,
  path: string,
  request?: LocalPairingRequest,
) {
  return fetch(controlUrl(marker, path), {
    ...(request && { body: JSON.stringify(request) }),
    redirect: "error",
    headers: { authorization: `Bearer ${marker.controlToken}` },
    method: "POST",
    signal: AbortSignal.timeout(requestDeadlineMilliseconds),
  });
}

function assertAccepted(marker: RuntimeMarker, response: Response) {
  if (!response.ok) {
    throw new Error(
      `Rebase (PID ${marker.pid}) refused the request with HTTP ${response.status}.`,
    );
  }
}

function untilReady(child: ChildProcess) {
  return new Promise<void>((resolve, reject) => {
    const ready = (message: unknown) => {
      if (message !== "ready") return;
      settle(() => {
        child.disconnect();
        child.unref();
        resolve();
      });
    };
    const exited = (code: number | null) =>
      settle(() => reject(new Error(`The server exited with ${code}.`)));
    const failed = (error: Error) => settle(() => reject(error));
    const settle = (finish: () => void) => {
      clearTimeout(deadline);
      child.off("message", ready);
      child.off("exit", exited);
      child.off("error", failed);
      finish();
    };
    const deadline = setTimeout(
      () =>
        settle(() => {
          child.kill();
          reject(new Error("The server did not report ready in time."));
        }),
      startDeadlineMilliseconds,
    );
    child.on("message", ready);
    child.once("exit", exited);
    child.once("error", failed);
  });
}

async function untilMarker<A>(
  home: string,
  deadlineMilliseconds: number,
  find: () => Promise<A | undefined>,
) {
  const path = markerPath(home);
  await mkdir(dirname(path), { mode: 0o700, recursive: true });
  return new Promise<A | undefined>((resolve) => {
    let settled = false;
    const watcher = watch(dirname(path));
    const settle = (value: A | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      watcher.close();
      resolve(value);
    };
    const check = async () => {
      const found = await find();
      if (found !== undefined) settle(found);
    };
    const deadline = setTimeout(
      () => void find().then(settle),
      Math.max(deadlineMilliseconds, 0),
    );
    watcher.on("change", () => void check());
    watcher.on("error", () => void find().then(settle));
    void check();
  });
}

function markerPath(home: string) {
  return environmentPaths(join(home, ".rebase")).runtimeMarker;
}

function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function answers(origin: string) {
  try {
    await fetch(origin, {
      method: "HEAD",
      signal: AbortSignal.timeout(requestDeadlineMilliseconds),
    });
    return true;
  } catch {
    return false;
  }
}

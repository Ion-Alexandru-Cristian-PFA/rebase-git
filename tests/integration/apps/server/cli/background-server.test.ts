import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  environmentShutdownPath,
  type LocalPairingRequest,
} from "#contracts/environment-authorization/environment-authorization.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { TerminalsApi } from "#contracts/terminal/terminal.contract.ts";
import { readRuntimeMarker } from "#server/app/runtime/runtime-marker.ts";
import { startEnvironmentServer } from "#server/app/server/serve-environment.ts";
import { openServer, stopServer } from "#server/cli/background-server.ts";
import {
  cliPath,
  startEnvironmentServer as startCli,
} from "#tests-support/environment-server.ts";
import { createRepository } from "#tests-support/git.ts";
import { exchangePairing } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";
import { connectEnvironment } from "#web/platform/environment/environment-connection.ts";

const homes = new Set<string>();

afterEach(async () => {
  for (const home of homes) {
    await runCli(home, ["stop"]);
    await removeTemporaryDirectory(home);
  }
  homes.clear();
});

describe("rebase", () => {
  it("keeps the default server attached and reports Git and request failures in its terminal", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase foreground "));
    homes.add(home);
    const server = startCli(home);
    try {
      const url = await server.waitForPairingUrl();
      expect((await readRuntimeMarker(markerPath(home)))?.pid).toBe(
        server.child.pid,
      );
      const origin = new URL(url).origin;
      const connection = await connectEnvironment(
        origin,
        await exchangePairing(origin, url, "CLI"),
        { changed: () => {} },
      );
      try {
        await expect(
          connection.requests(RepositoryCatalogApi.remember, { path: home }),
        ).rejects.toMatchObject({ _tag: "Rejected" });
        await expect.poll(server.stderr).toContain("git rev-parse");
        await expect.poll(server.stderr).toContain("repositories/remember");
        expect(server.stderr()).not.toContain(new URL(url).hash);
      } finally {
        connection.close();
      }
      expect(await stopServer(home, "update")).toMatchObject({
        state: "foreground",
      });
      expect(processId((await runCli(home, ["status"])).stdout)).toBe(
        server.child.pid,
      );
    } finally {
      await server.stop();
    }
  });

  it("starts one background server, reuses it for new pairings and stops it", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase cli șț "));
    homes.add(home);
    await expect(runCli(home, ["status"])).resolves.toMatchObject({
      code: 1,
      stdout: "Rebase is not running.\n",
    });

    const started = await runCli(home, ["open"]);
    expect(started.code).toBe(0);
    const startedPairing = pairingUrl(started.stdout);
    const status = await runCli(home, ["status"]);
    expect(status.code).toBe(0);
    expect(status.stdout).toContain(`URL: ${new URL(startedPairing).origin}\n`);
    const pid = processId(status.stdout);

    const reused = await runCli(home, ["open"]);
    const reusedPairing = pairingUrl(reused.stdout);
    expect(reusedPairing).not.toBe(startedPairing);
    await expect(
      exchangePairing(new URL(reusedPairing).origin, reusedPairing, "CLI"),
    ).resolves.toMatchObject({ type: "bearer" });
    expect(processId((await runCli(home, ["status"])).stdout)).toBe(pid);

    await expect(runCli(home, ["stop"])).resolves.toMatchObject({
      code: 0,
      stdout: `Stopped Rebase (PID ${pid}).\n`,
    });
    await expect(runCli(home, ["status"])).resolves.toMatchObject({ code: 1 });
  });

  it("answers an MCP agent, starting the server when it is not running", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase mcp "));
    homes.add(home);
    const agent = startCli(home, ["mcp"]);
    const ping = (id: number) => {
      agent.child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method: "ping" })}\n`,
      );
      return agent.waitFor((output) =>
        output.split("\n").find((line) => line.includes(`"id":${id}`)),
      );
    };

    expect(JSON.parse(await ping(1))).toMatchObject({ id: 1, result: {} });
    expect((await runCli(home, ["stop"])).code).toBe(0);
    expect(JSON.parse(await ping(2))).toMatchObject({ id: 2, result: {} });

    const exited = once(agent.child, "exit");
    agent.child.stdin.end();
    expect((await exited)[0]).toBe(0);
    expect(agent.stderr()).not.toContain("failed");
  });

  it("pairs through the advertised address while keeping control on a separate local port", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase remote "));
    homes.add(home);
    const started = await runCli(home, [
      "open",
      "--host",
      "::1",
      "--no-browser",
    ]);
    expect(started.code, started.stderr).toBe(0);
    const first = pairingUrl(started.stdout);
    const { origin, hostname } = new URL(first);
    expect(hostname).toBe("[::1]");
    const marker = await readRuntimeMarker(
      join(home, ".rebase", "runtime", "runtime.json"),
    );
    const response = await fetch(origin + environmentShutdownPath, {
      method: "POST",
      headers: { authorization: `Bearer ${marker?.controlToken}` },
    });
    expect(response.status).toBe(404);

    const blocked = await runCli(home, ["open", "--host", "127.0.0.1"]);
    expect(blocked.code).toBe(1);
    expect(blocked.stderr).toContain("rebase stop");
    const fresh = pairingUrl(
      (await runCli(home, ["open", "--no-browser"])).stdout,
    );
    expect(fresh).not.toBe(first);
    expect(new URL(fresh).origin).toBe(origin);
    await expect(exchangePairing(origin, fresh, "CLI")).resolves.toMatchObject({
      type: "bearer",
    });
    expect((await runCli(home, ["stop"])).code).toBe(0);
  });

  it("refuses a live incompatible server until an explicit stop", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase versions "));
    homes.add(home);
    const started = await runCli(home, ["open"]);
    expect(started.code, started.stderr).toBe(0);
    const path = join(home, ".rebase", "runtime", "runtime.json");
    const marker = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...marker, protocol: 999 }));
    const blocked = await runCli(home, ["open"]);
    expect(blocked.code).toBe(1);
    expect(blocked.stderr).toContain("rebase stop");
    expect(processId((await runCli(home, ["status"])).stdout)).toBe(marker.pid);
    expect((await runCli(home, ["stop"])).code).toBe(0);
    expect((await runCli(home, ["open"])).code).toBe(0);
  });

  it("replaces an older server only once its terminals are closed", async () => {
    const home = await realpath(
      await mkdtemp(join(tmpdir(), "rebase outdated ")),
    );
    homes.add(home);
    const path = markerPath(home);
    const open = () => openAs(home, "desktop");
    const { origin, pairingUrl } = await open();
    const marker = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...marker, version: "0.0.1" }));
    const connection = await connectEnvironment(
      origin,
      await exchangePairing(origin, pairingUrl, "Client"),
      { changed: () => {} },
    );
    const worktreePath = join(home, "repository");
    await createRepository(worktreePath);
    const { id: repositoryId } = await connection.requests(
      RepositoryCatalogApi.remember,
      { path: worktreePath },
    );
    const worktree = { repositoryId, worktreePath };
    const { id } = await connection.requests(TerminalsApi.open, {
      ...worktree,
      cols: 80,
      rows: 24,
    });

    expect(await open()).toMatchObject({ outdatedVersion: "0.0.1" });
    expect((await readRuntimeMarker(path))?.pid).toBe(marker.pid);

    await connection.requests(TerminalsApi.close, { ...worktree, id });
    connection.close();
    await expect
      .poll(async () => (await open()).outdatedVersion)
      .toBeUndefined();
    expect(await readRuntimeMarker(path)).toMatchObject({
      port: marker.port,
      version: marker.version,
    });
  });

  it("reuses a newer server", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase newer "));
    homes.add(home);
    await openAs(home, "browser");
    const path = markerPath(home);
    const marker = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...marker, version: "999.0.0" }));

    expect(await openAs(home, "browser")).not.toHaveProperty("outdatedVersion");

    expect((await readRuntimeMarker(path))?.pid).toBe(marker.pid);
  });

  it.each(["is gone", "was replaced", "was replaced on its port"])(
    "opens when another client stopped the older server first and it %s",
    async (outcome) => {
      const home = await mkdtemp(join(tmpdir(), "rebase race "));
      homes.add(home);
      const path = markerPath(home);
      let replacement: number | undefined;
      const older = createHttpServer(async (request, response) => {
        if (request.method === "HEAD") {
          response.end();
          return;
        }
        older.close();
        await rm(path);
        if (outcome !== "is gone") {
          await runCli(home, ["open"]);
          replacement = (await readRuntimeMarker(path))?.pid;
        }
        if (outcome === "was replaced on its port")
          response.writeHead(401).end();
        else request.socket.destroy();
      });
      await new Promise<void>((listening) => {
        older.listen(0, "127.0.0.1", listening);
      });
      const { port } = older.address() as AddressInfo;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        JSON.stringify({
          controlToken: "token",
          host: "127.0.0.1",
          origin: `http://127.0.0.1:${port}`,
          pid: process.pid,
          port,
          startedAt: new Date().toISOString(),
          version: "0.0.1",
        }),
      );

      const { origin, pairingUrl } = await openAs(home, "browser");

      await exchangePairing(origin, pairingUrl, "CLI");
      const running = await readRuntimeMarker(path);
      expect(running?.pid).not.toBe(process.pid);
      if (replacement !== undefined) expect(running?.pid).toBe(replacement);
    },
  );

  it("pairs simultaneous clients after a crash even when the stale PID is reused", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase crash "));
    homes.add(home);
    const started = await runCli(home, ["open"]);
    const origin = new URL(pairingUrl(started.stdout)).origin;
    const pid = processId((await runCli(home, ["status"])).stdout);
    process.kill(pid, "SIGKILL");
    await expect
      .poll(async () => (await runCli(home, ["status"])).code)
      .toBe(1);
    const path = join(home, ".rebase", "runtime", "runtime.json");
    const marker = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...marker, pid: process.pid }));
    const clients = await Promise.all([
      runCli(home, ["open"]),
      runCli(home, ["open"]),
    ]);
    const urls = clients.map(({ code, stderr, stdout }) => {
      expect(code, stderr).toBe(0);
      return pairingUrl(stdout);
    });
    expect(new Set(urls).size).toBe(2);
    for (const url of urls) {
      expect(new URL(url).origin).toBe(origin);
      await exchangePairing(origin, url, "CLI");
    }
    expect(processId((await runCli(home, ["status"])).stdout)).not.toBe(
      process.pid,
    );
  });

  it("says how to start again when another program took the saved port", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase port "));
    homes.add(home);
    const started = await runCli(home, ["open"]);
    const port = Number(new URL(pairingUrl(started.stdout)).port);
    await runCli(home, ["stop"]);
    const program = createServer();
    await new Promise<void>((listening) => {
      program.listen(port, "127.0.0.1", listening);
    });

    const blocked = await runCli(home, ["open"]).finally(() => program.close());

    expect(blocked.code).toBe(1);
    expect(blocked.stderr).toContain(
      `Port ${port} is already in use on 127.0.0.1. Close the program using it, or choose another port with --port <port>.`,
    );
  });

  it("leaves a server without a shutdown endpoint to the desktop app", async () => {
    const home = await mkdtemp(join(tmpdir(), "rebase cli desktop "));
    homes.add(home);
    const server = await startEnvironmentServer({ home });
    try {
      await expect(runCli(home, ["stop"])).resolves.toMatchObject({
        code: 1,
        stdout: `The Rebase desktop app is running the server (PID ${process.pid}). Quit the desktop app to stop it.\n`,
      });
      await expect(runCli(home, ["status"])).resolves.toMatchObject({
        code: 0,
      });
    } finally {
      await server.close();
    }
  });
});

function markerPath(home: string) {
  return join(home, ".rebase", "runtime", "runtime.json");
}

function openAs(home: string, client: LocalPairingRequest["client"]) {
  return openServer(
    home,
    async () => ({
      command: process.execPath,
      arguments: [cliPath],
      env: { HOME: home, USERPROFILE: home },
    }),
    { client },
  );
}

function pairingUrl(stdout: string) {
  const url = stdout.match(
    /^Pairing URL: (http:\/\/(?:localhost|\[::1\]):\d+\/pair#\S+)$/m,
  )?.[1];
  if (url === undefined) throw new Error(`No pairing URL in:\n${stdout}`);
  return url;
}

function processId(stdout: string) {
  return Number(stdout.match(/^PID: (\d+)$/m)?.[1]);
}

function runCli(home: string, arguments_: readonly string[]) {
  const child = spawn(process.execPath, [cliPath, ...arguments_], {
    env: { ...process.env, BROWSER: "none", HOME: home, USERPROFILE: home },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  return new Promise<{ code: number | null; stderr: string; stdout: string }>(
    (resolveRun, rejectRun) => {
      child.once("error", rejectRun);
      child.once("close", (code) => resolveRun({ code, stderr, stdout }));
    },
  );
}

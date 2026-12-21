import { execFile } from "node:child_process";
import { homedir } from "node:os";
import type {
  DesktopEnvironmentAccess,
  EnvironmentAccessPurpose,
} from "#contracts/desktop-host/desktop-host.contract.ts";
import {
  EnvironmentPairingExchanged,
  type ExchangeEnvironmentPairing,
  environmentPairingExchangePath,
} from "#contracts/environment-authorization/environment-authorization.contract.ts";
import {
  browserOrigin,
  findRunningServer,
  openServer,
  type ServerLaunch,
  serverCrashed,
} from "#server/cli/background-server.ts";

export type DesktopRenderer =
  | { readonly type: "file"; readonly path: string }
  | { readonly type: "url"; readonly url: string };

export async function connectDesktop(
  launch: ServerLaunch,
): Promise<DesktopEnvironmentAccess> {
  const { origin, pairingUrl } = await openServer(
    homedir(),
    () => serverLaunch(launch),
    { client: "desktop" },
  );
  const { credential } = await exchangeEnvironmentPairing(origin, {
    label: "Rebase desktop",
    pairingMaterial: new URL(pairingUrl).hash.slice(1),
  });
  return { origin, credential };
}

export function createAccessRenewal(
  connect: () => Promise<DesktopEnvironmentAccess>,
) {
  let recovering = false;
  return async (
    access: DesktopEnvironmentAccess,
    purpose: EnvironmentAccessPurpose,
  ) => {
    const server = await findRunningServer(homedir());
    recovering =
      server === undefined && (recovering || (await serverCrashed(homedir())));
    if (server !== undefined && browserOrigin(server) === access.origin)
      return access;
    if (server === undefined && purpose === "reconnect" && !recovering)
      throw new Error("The Rebase server was stopped.");
    const renewed = await connect();
    recovering = false;
    return renewed;
  };
}

export async function exchangeEnvironmentPairing(
  origin: string,
  exchange: ExchangeEnvironmentPairing,
) {
  const response = await fetch(
    new URL(environmentPairingExchangePath, origin),
    {
      body: JSON.stringify(exchange),
      headers: { "content-type": "application/json" },
      method: "POST",
    },
  );
  if (!response.ok)
    throw new Error(
      `The Environment refused pairing (${response.status}): ${await response.text()}`,
    );
  return EnvironmentPairingExchanged.parse(await response.json());
}

async function serverLaunch(launch: ServerLaunch): Promise<ServerLaunch> {
  if (process.platform === "linux") {
    const closeChromiumDescriptors = `for path in /proc/self/fd/*; do
        fd=\${path##*/}
        if ((fd >= 4)); then exec {fd}>&-; fi
      done
      exec "$@"`;
    return {
      command: "bash",
      arguments: [
        "-c",
        closeChromiumDescriptors,
        "--",
        launch.command,
        ...launch.arguments,
      ],
      env: withoutAppImage(process.env),
    };
  }
  if (process.platform !== "darwin") return launch;
  const PATH = await loginShellPath(
    process.env.SHELL ?? "/bin/zsh",
    process.env.PATH,
  );
  return { ...launch, env: { PATH } };
}

export function withoutAppImage(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const { APPDIR: mount, APPIMAGE: image } = environment;
  if (!mount || !image) return {};
  const outside = (value: string) =>
    value
      .split(":")
      .filter((path) => path !== "" && !`${path}/`.startsWith(`${mount}/`))
      .join(":") || undefined;
  return {
    ...Object.fromEntries(
      Object.entries(environment)
        .filter(([, value]) => value?.includes(mount))
        .map(([name, value = ""]) => [name, outside(value)]),
    ),
    APPDIR: undefined,
    APPIMAGE: undefined,
    ARGV0: undefined,
    OWD: undefined,
  };
}

const loginShellPathMarker = "__REBASE_LOGIN_SHELL_PATH__";

export function loginShellPath(
  shell: string,
  inheritedPath: string | undefined,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const probe = execFile(
      shell,
      [
        "-ilc",
        `printf '${loginShellPathMarker}%s${loginShellPathMarker}' "$PATH"`,
      ],
      { encoding: "utf8", killSignal: "SIGKILL", timeout: 5_000 },
      (_error, stdout) => {
        const [, shellPath] = stdout.split(loginShellPathMarker);
        const entries = [shellPath, inheritedPath].flatMap(
          (path) => path?.split(":") ?? [],
        );
        const path = [...new Set(entries.filter(Boolean))].join(":");
        resolve(path || undefined);
      },
    );
    probe.stdin?.end();
  });
}

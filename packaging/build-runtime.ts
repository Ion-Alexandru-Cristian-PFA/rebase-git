import { execFile } from "node:child_process";
import { cp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, parse } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { buildProcessMonitor } from "#packaging/build-process-monitor.ts";

const packageMetadata = JSON.parse(await readFile("package.json", "utf8")) as {
  readonly version: string;
};
export const productVersion =
  process.env.RELEASE_VERSION ?? packageMetadata.version;
const execute = promisify(execFile);
const packageManagerCommand =
  process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "pnpm";
const packageManagerArguments =
  process.platform === "win32"
    ? ["/d", "/c", "pnpm.cmd", "build:web"]
    : ["build:web"];

export async function buildRuntime(runtime: string, arch: string) {
  await execute(packageManagerCommand, packageManagerArguments, {
    env: { ...process.env, REBASE_PRODUCT_VERSION: productVersion },
  });

  const processMonitorKey = `${process.platform}-${arch}`;
  const processMonitor = await buildProcessMonitor(processMonitorKey);
  await rm(runtime, { force: true, recursive: true });
  await mkdir(runtime, { recursive: true });
  await Promise.all([
    cp(processMonitor, `${runtime}/process-monitor/${processMonitorKey}`, {
      recursive: true,
    }),
    cp("src/apps/server/persistence/migrations", `${runtime}/migrations`, {
      recursive: true,
    }),
    cp("src/apps/web/dist/web", `${runtime}/web`, { recursive: true }),
    writeFile(
      join(runtime, "package.json"),
      JSON.stringify({ private: true, type: "module" }),
    ),
    copyTerminal(runtime, processMonitorKey),
    buildNode("src/apps/server/cli.ts", join(runtime, "runtime.js")),
  ]);
}

export function buildNode(entry: string, outfile: string) {
  return build({
    banner: {
      js: 'import { createRequire as createNodeRequire } from "node:module"; const require = createNodeRequire(import.meta.url);',
    },
    bundle: true,
    conditions: ["node", "import"],
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      REBASE_PRODUCT_VERSION: JSON.stringify(productVersion),
    },
    entryPoints: { [parse(outfile).name]: entry },
    outdir: dirname(outfile),
    splitting: true,
    external: ["electron", "@lydell/node-pty"],
    format: "esm",
    minifySyntax: true,
    platform: "node",
    target: "node24",
  });
}

async function copyTerminal(runtime: string, processMonitorKey: string) {
  const terminal = dirname(await realpath("node_modules/@lydell/node-pty"));
  for (const name of ["node-pty", `node-pty-${processMonitorKey}`]) {
    await cp(
      await realpath(join(terminal, name)),
      join(runtime, "node_modules", "@lydell", name),
      { recursive: true },
    );
  }
}

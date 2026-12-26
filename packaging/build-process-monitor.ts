import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const manifest = "native/process-monitor/Cargo.toml";
export const rustTargets: Readonly<Record<string, string>> = {
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
  "linux-arm64": "aarch64-unknown-linux-musl",
  "linux-x64": "x86_64-unknown-linux-musl",
  "win32-arm64": "aarch64-pc-windows-msvc",
  "win32-x64": "x86_64-pc-windows-msvc",
};

export const processMonitorOutput = "native/process-monitor/dist";
const sources = [
  "native/process-monitor/src/main.rs",
  "native/process-monitor/Cargo.lock",
  manifest,
  "rust-toolchain.toml",
  "packaging/build-process-monitor.ts",
  "packaging/third-party-licenses.ts",
];

export async function buildProcessMonitor(
  key = `${process.platform}-${process.arch}`,
) {
  const target = rustTargets[key];
  if (target === undefined)
    throw new Error(`The process monitor has no Rust target for ${key}.`);
  const windows = key.startsWith("win32-");
  const executable = windows
    ? "rebase-process-monitor.exe"
    : "rebase-process-monitor";
  const destination = join(processMonitorOutput, key);
  await buildOnce(destination, async () => {
    await execute("rustup", ["target", "add", target]);
    await execute(
      "cargo",
      [
        "build",
        "--release",
        "--locked",
        "--manifest-path",
        manifest,
        "--target",
        target,
      ],
      {
        env: {
          ...process.env,
          ...(windows ? { RUSTFLAGS: "-C target-feature=+crt-static" } : {}),
        },
        maxBuffer: 16 * 1_048_576,
      },
    );
    await cp(
      join("native/process-monitor/target", target, "release", executable),
      join(destination, executable),
    );
    if (!windows) await chmod(join(destination, executable), 0o755);
  });
  return destination;
}

export async function buildOnce(output: string, build: () => Promise<void>) {
  const builtFrom = `${output}.sha256`;
  const source = await sourceHash();
  if ((await readFile(builtFrom, "utf8").catch(() => "")) === source) return;
  await execute("rustup", ["toolchain", "install"]);
  await rm(builtFrom, { force: true });
  await rm(output, { force: true, recursive: true });
  await mkdir(output, { recursive: true });
  await build();
  await writeFile(builtFrom, source);
}

async function sourceHash() {
  const hash = createHash("sha256");
  for (const path of sources) hash.update(await readFile(path));
  return hash.digest("hex");
}

if (import.meta.main) console.log(await buildProcessMonitor());

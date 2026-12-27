import { execFile } from "node:child_process";
import { chmod, cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { buildRuntime, productVersion } from "#packaging/build-runtime.ts";
import { installNode } from "#packaging/bundled-node.ts";
import {
  releaseArchiveName,
  tarCommand,
} from "#server/features/cli-updates/releases.ts";

const execute = promisify(execFile);
const windows = process.platform === "win32";
const key = `${process.platform}-${process.arch}`;
const stage = resolve("release", `archive-${key}`);
const archive = resolve("release", releaseArchiveName(productVersion));

await buildRuntime(stage, process.arch);
await mkdir(join(stage, "bin"));
await cp("LICENSE", join(stage, "LICENSE"));
await installNode(stage, process.arch);
await writeLaunchers();
await rm(archive, { force: true });
const entries = await readdir(stage);
await execute(
  tarCommand(),
  [windows ? "-acf" : "-czf", relative(stage, archive), ...entries],
  { cwd: stage, env: { ...process.env, COPYFILE_DISABLE: "1" } },
);
await rm(stage, { force: true, recursive: true });
console.log(archive);

async function writeLaunchers() {
  if (windows) {
    await writeFile(
      join(stage, "bin", "rebase.cmd"),
      '@"%~dp0..\\node.exe" "%~dp0..\\runtime.js" %*\r\n',
    );
    return;
  }
  const launcher = join(stage, "bin", "rebase");
  await writeFile(
    launcher,
    [
      "#!/bin/sh",
      'dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
      'exec "$dir/../node" "$dir/../runtime.js" "$@"',
      "",
    ].join("\n"),
  );
  await chmod(launcher, 0o755);
}

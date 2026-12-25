import { mkdir, rm, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildNode } from "#packaging/build-runtime.ts";

export async function setup() {
  const directory = resolve("tests/.artifacts/cli");
  await rm(directory, { force: true, recursive: true });
  await mkdir(directory, { recursive: true });
  const link = (target: string, name: string) =>
    symlink(resolve(target), join(directory, name), "junction");
  await Promise.all([
    buildNode("src/apps/server/cli.ts", join(directory, "runtime.js")),
    link("src/apps/server/persistence/migrations", "migrations"),
    link("src/apps/web/dist/web", "web"),
    link("native/process-monitor/dist", "process-monitor"),
  ]);
  process.env.REBASE_TEST_CLI = join(directory, "runtime.js");
}

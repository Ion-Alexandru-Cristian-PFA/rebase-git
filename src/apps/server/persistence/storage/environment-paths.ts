import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { storageOperation } from "#server/persistence/sqlite/storage-operation.ts";

export interface EnvironmentPaths {
  readonly root: string;
  readonly runtimeDirectory: string;
  readonly runtimeMarker: string;
  readonly secretsDirectory: string;
  readonly serverSecret: string;
  readonly stateDatabase: string;
  readonly stateDirectory: string;
  readonly worktreesDirectory: string;
}

export function environmentPaths(root: string): EnvironmentPaths {
  const runtimeDirectory = join(root, "runtime");
  const secretsDirectory = join(root, "secrets");
  const stateDirectory = join(root, "state");

  return {
    root,
    runtimeDirectory,
    runtimeMarker: join(runtimeDirectory, "runtime.json"),
    secretsDirectory,
    serverSecret: join(secretsDirectory, "server.key"),
    stateDatabase: join(stateDirectory, "state.sqlite"),
    stateDirectory,
    worktreesDirectory: join(root, "worktrees"),
  };
}

export function prepareEnvironmentDirectories(paths: EnvironmentPaths) {
  const directories = [
    paths.root,
    paths.stateDirectory,
    paths.runtimeDirectory,
    paths.secretsDirectory,
  ];

  return storageOperation("Could not prepare Environment storage", async () => {
    for (const directory of directories) {
      await mkdir(directory, { mode: 0o700, recursive: true });
      if (process.platform !== "win32") {
        await chmod(directory, 0o700);
      }
    }
  });
}

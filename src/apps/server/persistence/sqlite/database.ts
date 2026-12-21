import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";
import { migrateEnvironmentState } from "#server/persistence/sqlite/migrations.ts";
import { storageSync } from "#server/persistence/sqlite/storage-operation.ts";
import type { EnvironmentPaths } from "#server/persistence/storage/environment-paths.ts";

const busyTimeoutMilliseconds = 1_000;
const openFailure = "Could not open Environment state";

export function openEnvironmentDatabase(paths: EnvironmentPaths) {
  const database = storageSync(
    openFailure,
    () =>
      new DatabaseSync(paths.stateDatabase, {
        allowUnknownNamedParameters: false,
        enableForeignKeyConstraints: true,
        timeout: busyTimeoutMilliseconds,
      }),
  );
  try {
    storageSync(openFailure, () => {
      configureDatabase(database);
      migrateEnvironmentState(drizzle({ client: database }));
      restrictDatabasePermissions(paths.stateDatabase);
    });
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function configureDatabase(database: DatabaseSync) {
  database.exec(`
    PRAGMA busy_timeout = ${busyTimeoutMilliseconds};
    PRAGMA synchronous = NORMAL;
  `);
  enableWriteAheadLogging(database);
}

function enableWriteAheadLogging(database: DatabaseSync) {
  try {
    database.exec("PRAGMA journal_mode = WAL;");
  } catch (error) {
    if (readJournalMode(database) !== "wal") throw error;
  }
}

function readJournalMode(database: DatabaseSync) {
  const result = database.prepare("PRAGMA journal_mode").get() as {
    journal_mode: string;
  };
  return result.journal_mode;
}

function restrictDatabasePermissions(path: string) {
  if (process.platform !== "win32") {
    chmodSync(path, 0o600);
  }
}

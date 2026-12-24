import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import { RepositoryPath } from "#contracts/git/git-values.contract.ts";
import { IndexEntry } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { isMissingPath } from "#server/error-inspection.ts";
import { readHead } from "#server/repository/read-head.ts";

const TakenFile = z.object({
  path: RepositoryPath,
  after: IndexEntry,
  left: IndexEntry,
});
export type TakenFile = z.infer<typeof TakenFile>;
const AmendRecord = z.object({
  head: z.string(),
  files: z.array(TakenFile).min(1).readonly(),
});

export type TakenFiles = ReadonlyMap<string, TakenFile>;

function recordPath(gitDirectory: string) {
  return join(gitDirectory, "rebase-amend.json");
}

async function recordIo<Value>(operation: () => Promise<Value>) {
  try {
    return await operation();
  } catch {
    throw repositoryRejected(
      "GitFailed",
      "Could not read or save what Amend left out of the commit.",
    );
  }
}

async function readRecord(gitDirectory: string) {
  const saved = await recordIo(() =>
    readFile(recordPath(gitDirectory), "utf8").catch((error) => {
      if (isMissingPath(error)) return null;
      throw error;
    }),
  );
  if (saved === null) return null;
  try {
    return AmendRecord.parse(JSON.parse(saved));
  } catch {
    return null;
  }
}

export async function readTaken(
  indexFile: string,
  head: string | null,
): Promise<TakenFiles> {
  const record = await readRecord(dirname(indexFile));
  return new Map(
    record?.head === head ? record.files.map((file) => [file.path, file]) : [],
  );
}

export async function saveTaken(
  indexFile: string,
  head: string | null,
  files: TakenFiles,
) {
  if (files.size === 0) return () => dropAmendRecord(dirname(indexFile));
  const path = recordPath(dirname(indexFile));
  const temporary = `${path}.${randomUUID()}`;
  await recordIo(async () => {
    try {
      const file = await open(temporary, "wx");
      try {
        await file.writeFile(
          JSON.stringify({ head, files: [...files.values()] }),
        );
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  });
  return async () => {};
}

export function dropAmendRecord(gitDirectory: string) {
  return recordIo(() => rm(recordPath(gitDirectory), { force: true }));
}

export async function amendReason(
  gitDirectory: string,
  readHead: () => Promise<string | null>,
) {
  const record = await readRecord(gitDirectory);
  return record !== null && record.head === (await readHead())
    ? "Commit or turn off Amend first."
    : null;
}

export async function requireNothingTaken(
  git: GitCommandRunner,
  directory: string,
  gitDirectory: string,
) {
  const reason = await amendReason(gitDirectory, () =>
    readHead(git, directory),
  );
  if (reason !== null) throw repositoryRejected("Incompatible", reason);
}

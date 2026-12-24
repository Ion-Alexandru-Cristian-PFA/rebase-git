import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import { RepositoryPath } from "#contracts/git/git-values.contract.ts";
import {
  IndexEntry,
  type RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  readCheckout,
  readHeadAndIndexPath,
} from "#server/features/repository-changes/git/read-head.ts";

const TakenFile = z.object({
  path: RepositoryPath,
  after: IndexEntry,
  left: IndexEntry,
});
export type TakenFile = z.infer<typeof TakenFile>;
const AmendRecord = z.object({
  head: z.string(),
  checkout: z.string(),
  files: z.array(TakenFile).min(1).readonly(),
});

type Position = Pick<RepositoryChanges, "head" | "checkout">;

export type TakenFiles = ReadonlyMap<string, TakenFile>;

function recordPath(indexFile: string) {
  return join(dirname(indexFile), "rebase-amend.json");
}

async function readRecord(indexFile: string) {
  try {
    const saved = await readFile(recordPath(indexFile), "utf8");
    return AmendRecord.parse(JSON.parse(saved));
  } catch {
    return null;
  }
}

export async function readTaken(
  indexFile: string,
  { head, checkout }: Position,
): Promise<TakenFiles> {
  const record = await readRecord(indexFile);
  return new Map(
    record?.head === head && record?.checkout === checkout
      ? record.files.map((file) => [file.path, file])
      : [],
  );
}

export async function saveTaken(
  indexFile: string,
  { head, checkout }: Position,
  files: TakenFiles,
) {
  if (files.size === 0) return dropAmendRecord(indexFile);
  const path = recordPath(indexFile);
  const temporary = `${path}.${randomUUID()}`;
  await changeIo(async () => {
    try {
      const file = await open(temporary, "wx");
      try {
        await file.writeFile(
          JSON.stringify({ head, checkout, files: [...files.values()] }),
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
}

export function dropAmendRecord(indexFile: string) {
  return changeIo(() => rm(recordPath(indexFile), { force: true }));
}

export async function requireNothingTaken(
  git: GitCommandRunner,
  directory: string,
) {
  const { head, indexPath } = await readHeadAndIndexPath(git, directory);
  if ((await readRecord(indexPath)) === null) return;
  const checkout = await readCheckout(git, directory);
  if ((await readTaken(indexPath, { head, checkout })).size > 0)
    throw repositoryRejected("Incompatible", "Commit or turn off Amend first.");
  await dropAmendRecord(indexPath);
}

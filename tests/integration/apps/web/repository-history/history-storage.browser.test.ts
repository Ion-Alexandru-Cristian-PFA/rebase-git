import { expect, it, vi } from "vite-plus/test";
import { historyCommit } from "#tests-support/history.ts";
import {
  openRepository,
  readRepositories,
  storeCommits,
} from "#web/features/repository-history/history-database.ts";
import { writeWithEviction } from "#web/features/repository-history/worker/history-storage.ts";

it("makes room by dropping a closed history whose first synchronization never finished", async () => {
  const interrupted = await openRepository(
    crypto.randomUUID(),
    crypto.randomUUID(),
  );
  await storeCommits(
    { ...interrupted, commitCount: 1 },
    [{ commit: historyCommit("c1"), epoch: 0, order: 0 }],
    false,
  );
  const write = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce({ _tag: "StorageUnavailable", quotaExceeded: true })
    .mockResolvedValue("stored");

  await expect(
    writeWithEviction(
      write,
      (environmentId) => environmentId !== interrupted.environmentId,
    ),
  ).resolves.toBe("stored");

  expect((await readRepositories()).map(({ id }) => id)).not.toContain(
    interrupted.id,
  );
});

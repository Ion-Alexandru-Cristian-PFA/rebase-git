import { expect, it } from "vite-plus/test";
import { historyCommit } from "#tests-support/history.ts";
import {
  openRepository,
  readRepositories,
  readTopology,
  storeCommits,
  writeTopology,
} from "#web/features/repository-history/history-database.ts";
import { HistoryGraph } from "#web/features/repository-history/history-graph.ts";

it("replaces history stored by a newer build", async () => {
  const newer = await openNewerDatabase();
  newer.close();

  await expect(readRepositories()).resolves.toEqual([]);
});

it("reads commits stored after the topology in history rank order", async () => {
  const record = await openRepository(crypto.randomUUID(), crypto.randomUUID());
  await writeTopology(record.id, new HistoryGraph().topology());
  for (const epoch of [-2, -3])
    await storeCommits(
      record,
      [0, 1].map((order) => ({
        commit: historyCommit(`${epoch}:${order}`),
        epoch,
        order,
      })),
      true,
    );

  const topology = await readTopology(record.id);

  expect(topology?.recent.map(({ epoch, order }) => [epoch, order])).toEqual([
    [-3, 0],
    [-3, 1],
    [-2, 0],
    [-2, 1],
  ]);
});

function openNewerDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(
      "rebase-repository-history",
      Number.MAX_SAFE_INTEGER,
    );
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

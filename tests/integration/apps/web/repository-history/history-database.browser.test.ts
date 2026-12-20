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
  const store = (epoch: number, oids: readonly string[]) =>
    storeCommits(
      record,
      oids.map((oid, order) => ({ commit: historyCommit(oid), epoch, order })),
      true,
    );
  await store(-2, ["retried", "older"]);
  await store(-3, ["newer", "retried"]);

  const topology = await readTopology(record.id);

  expect(
    topology?.recent.map(({ commit, epoch, order }) => [
      commit.oid,
      epoch,
      order,
    ]),
  ).toEqual([
    ["newer", -3, 0],
    ["retried", -3, 1],
    ["retried", -2, 0],
    ["older", -2, 1],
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

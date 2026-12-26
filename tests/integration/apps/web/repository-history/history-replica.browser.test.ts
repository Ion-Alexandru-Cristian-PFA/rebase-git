import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import type {
  RepositoryCommit,
  RepositoryHistoryRefTarget,
  RepositoryHistoryUpdate,
  SynchronizeRepositoryHistory,
} from "#contracts/repository-history/repository-history.contract.ts";
import {
  historyCommit,
  historyOid,
  historyScope,
  historyUpdates,
  linearHistory,
} from "#tests-support/history.ts";
import {
  openRepository,
  readTopology,
} from "#web/features/repository-history/history-database.ts";
import type { HistorySnapshot } from "#web/features/repository-history/history-worker-protocol.ts";
import { HistoryReplica } from "#web/features/repository-history/worker/history-replica.ts";
import type { EnvironmentSocket } from "#web/platform/environment/environment-connection.ts";

const repositoryId = "00000000-0000-4000-8000-000000000001";

describe("history replica in browser storage", () => {
  it("appends an incremental synchronization before the history it extends", async () => {
    const f = fixture();
    const base = [
      historyCommit("c3", ["c2"], 3),
      historyCommit("c2", ["c1"], 2),
      historyCommit("c1", [], 1),
    ];
    await f.synchronize(tips(["c3"]), base);
    await f.synchronize(tips(["c5"]), [
      historyCommit("c5", ["c4"], 5),
      historyCommit("c4", ["c3"], 4),
    ]);

    expect(f.requests.at(-1)).toEqual({
      repositoryId,
      knownTips: ["c3"],
      shallowOids: [],
    });
    expect(await f.oids(["c5"])).toEqual(["c5", "c4", "c3", "c2", "c1"]);
    expect(f.snapshot()).toMatchObject({
      status: "ready",
      synchronization: "complete",
      commitCount: 5,
    });
  });

  it("announces a long initial synchronization sparingly and finds commits between announcements", async () => {
    const f = fixture();
    const scope = historyScope([historyOid(0)]);
    let shownBeforeFind: number | undefined;
    let found: unknown;
    f.afterUpdate(async (index) => {
      if (index === 34) await f.replica.oids(scope, 0, 1);
      if (index !== 42) return;
      shownBeforeFind = f.snapshot().commitCount;
      found = await f.replica.find(scope, historyOid(20_000));
    });

    await f.synchronize(tips([historyOid(0)]), linearHistory(48 * 512));

    expect(
      f.snapshots
        .filter(({ synchronization }) => synchronization === "syncing")
        .map(({ commitCount }) => commitCount),
    ).toEqual([0, 0, 512, 4_608, 8_704, 12_800, 16_896, 20_992, 24_576]);
    expect(shownBeforeFind).toBe(16_896);
    expect(found).toEqual({ index: 20_000, expanded: [] });
    expect(f.snapshot()).toMatchObject({
      synchronization: "complete",
      commitCount: 24_576,
    });
  });

  it("answers positions from the shown rows until it announces new ones", async () => {
    const f = fixture();
    const main = (index: number) =>
      ({ name: "main", oid: historyOid(index), type: "branch" }) as const;
    const commits = linearHistory(12_000);
    const base = commits.slice(11_500);
    await f.synchronize(tips([main(11_500).oid], [main(11_500)]), base);
    const scope = historyScope([main(0)]);
    const answers: unknown[] = [];
    f.afterUpdate(async (index) => {
      const { total } = await f.replica.rows(scope, 0, 1);
      if (index > 0)
        answers.push([
          total,
          await f.replica.oids(scope, 499, 501),
          await f.replica.locate(scope, [historyOid(11_999)]),
        ]);
    });

    await f.synchronize(
      tips([main(0).oid], [main(0)]),
      commits.slice(0, 11_500),
    );

    expect(answers.length).toBeGreaterThan(1);
    for (const answer of answers)
      expect(answer).toEqual([500, [historyOid(11_999)], [499]]);
    expect(await f.replica.locate(scope, [historyOid(11_999)])).toEqual([
      11_999,
    ]);
  });

  it("keeps no topology for a partial history so a resumed synchronization stores each commit once", async () => {
    const f = fixture();
    await f.fail(tips(["c2"]), [
      historyCommit("c2", ["c1"], 2),
      historyCommit("c1", [], 1),
    ]);
    await f.replica.close();
    const reopened = fixture(f.environmentId);
    await expect.poll(() => reopened.snapshot().status).toBe("ready");
    await reopened.replica.close();

    const record = await openRepository(f.environmentId, repositoryId);
    await expect(readTopology(record.id)).resolves.toBeUndefined();
  });

  it("shows a preview at once and answers ancestry in Git's order once the full history arrives", async () => {
    const merge = historyCommit("merge", ["main", "topic"], 4);
    const topic = historyCommit("topic", ["base"], 2);
    const main = historyCommit("main", ["base"], 3);
    const base = historyCommit("base", [], 1);
    const history = [merge, topic, main, base];
    const preview = [merge, main, base];
    const expanded = historyScope(["merge"], {
      expanded: [{ childOid: "merge", parentOid: "topic" }],
    });
    const f = fixture();
    await f.fail(tips(["merge"]), [], preview);
    const shown = await f.oids(["merge"]);
    const early = [
      await f.replica.relation("merge", "main"),
      await f.replica.range("merge", "main"),
    ];
    await f.replica.close();

    const resumed = fixture(f.environmentId);
    await resumed.synchronize(tips(["merge"]), history, preview);
    const synchronized = await resumed.replica.oids(expanded, 0, 10);
    const relation = await resumed.replica.relation("merge", "main");
    await resumed.replica.close();
    const reopened = fixture(f.environmentId);

    expect(shown).toEqual(["merge", "main", "base"]);
    expect(early).toEqual([undefined, undefined]);
    expect(synchronized).toEqual(["merge", "topic", "main", "base"]);
    expect(relation).toEqual({ ahead: 2, behind: 0 });
    expect(await reopened.replica.oids(expanded, 0, 10)).toEqual(synchronized);
  });

  it("follows a force push and keeps replaced commits out of the new scope", async () => {
    const f = fixture();
    await f.synchronize(tips(["c3"]), [
      historyCommit("c3", ["c2"], 3),
      historyCommit("c2", ["c1"], 2),
      historyCommit("c1", [], 1),
    ]);
    await f.synchronize(tips(["rewritten"]), [
      historyCommit("rewritten", ["c1"], 4),
    ]);

    expect(await f.oids(["rewritten"])).toEqual(["rewritten", "c1"]);
    expect(f.requests.at(-1)?.knownTips).toEqual(["c3"]);
  });

  it("reopens, searches and switches scopes without a server", async () => {
    const online = fixture();
    await online.synchronize(tips(["main", "topic"]), [
      historyCommit("topic", ["base"], 3, "Topic change"),
      historyCommit("main", ["base"], 2, "Main change"),
      historyCommit("base", [], 1, "Base"),
    ]);
    await online.replica.close();

    const reopened = fixture(online.environmentId);

    expect(await reopened.oids(["main"])).toEqual(["main", "base"]);
    expect(await reopened.oids(["topic"])).toEqual(["topic", "base"]);
    const found = await reopened.replica.search(
      { text: "change", limit: 20 },
      new AbortController().signal,
    );
    expect(found.commits.map(({ oid }) => oid)).toEqual(["topic", "main"]);
    expect(found.complete).toBe(true);
    expect(reopened.requests).toEqual([]);
  });

  it("counts the matches after the shown page", async () => {
    const f = fixture();
    await f.synchronize(tips([historyOid(0)]), linearHistory(5));
    const { signal } = new AbortController();
    const text = linearHistory(1)[0]?.author.name ?? "";
    const { cursor = "" } = await f.replica.search({ text, limit: 2 }, signal);
    expect(await f.replica.searchCount({ text, cursor }, signal)).toEqual({
      count: 3,
    });
  });

  it("filters history search by author: and ref: prefixes", async () => {
    const f = fixture();
    const alexCommit = {
      ...historyCommit("c2", ["c1"], 2, "Fix diff rendering"),
      author: {
        name: "Alex Ion",
        email: "alex@example.test",
        timestampSeconds: 2,
        timezoneOffsetMinutes: 0,
      },
    };
    const jamieCommit = {
      ...historyCommit("c1", [], 1, "Fix diff rendering"),
      author: {
        name: "Jamie Lee",
        email: "jamie@example.test",
        timestampSeconds: 1,
        timezoneOffsetMinutes: 0,
      },
    };
    await f.synchronize(
      tips(
        ["c2", "c1"],
        [
          { name: "main", oid: "c2", type: "branch" },
          { name: "feature/perf", oid: "c1", type: "branch" },
        ],
      ),
      [alexCommit, jamieCommit],
    );

    const byAuthor = await f.replica.search(
      { text: "author:alex diff", limit: 20 },
      new AbortController().signal,
    );
    expect(byAuthor.commits.map(({ oid }) => oid)).toEqual(["c2"]);

    const byRef = await f.replica.search(
      { text: "ref:perf fix", limit: 20 },
      new AbortController().signal,
    );
    expect(byRef.commits.map(({ oid }) => oid)).toEqual(["c1"]);
  });

  it("clears the stored history and pauses synchronization until rebuilt", async () => {
    const f = fixture();
    await f.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);

    await f.replica.clear();

    expect(await f.oids(["c1"])).toEqual([]);
    expect(f.snapshot()).toMatchObject({
      status: "empty",
      synchronization: "paused",
    });
    await f.replica.rebuild();
    expect(f.snapshot().synchronization).toBe("idle");
    await f.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);
    expect(f.requests.at(-1)?.knownTips).toEqual([]);
    expect(await f.oids(["c1"])).toEqual(["c1"]);
  });

  it("loads the stored history again on the next synchronization after a failed load", async () => {
    const first = fixture();
    await first.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);
    await first.replica.close();
    failNextTransaction();

    const reopened = fixture(first.environmentId);
    await expect
      .poll(() => reopened.snapshot())
      .toMatchObject({
        status: "error",
        failure: { _tag: "StorageUnavailable" },
      });
    await reopened.synchronize(tips(["c1"]), []);

    expect(reopened.requests.at(-1)?.knownTips).toEqual(["c1"]);
    expect(await reopened.oids(["c1"])).toEqual(["c1"]);
    expect(reopened.snapshot().failure).toBeUndefined();
  });

  it("makes room for its own record when every write finds the disk full", async () => {
    const closed = Array.from({ length: 4 }, (): string => crypto.randomUUID());
    for (const environmentId of closed) {
      const other = fixture(environmentId);
      await other.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);
      await other.replica.close();
    }
    failRepositoryWrites((write) => write % 2 === 0);

    const f = fixture(
      crypto.randomUUID(),
      (environmentId) => !closed.includes(environmentId),
    );
    await f.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);

    expect(f.snapshots.filter(({ failure }) => failure !== undefined)).toEqual(
      [],
    );
    expect(await f.oids(["c1"])).toEqual(["c1"]);
  });

  it("starts over after its history was dropped to make room while it was closing", async () => {
    const environmentId = crypto.randomUUID();
    const f = fixture(environmentId, (other) => other !== environmentId);
    await f.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);
    const closing = Promise.withResolvers<void>();
    failRepositoryWrites((write) => {
      if (write === 0) closing.resolve(f.replica.close());
      return write === 0;
    });

    f.replica.synchronize({ socket: f.socket, repositoryId });
    await closing.promise;
    const reopened = fixture(environmentId);
    await reopened.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);

    expect(reopened.requests.at(-1)?.knownTips).toEqual([]);
    expect(await reopened.oids(["c1"])).toEqual(["c1"]);
  });

  it("keeps synchronizing after a rebuild that could not clear the stored history", async () => {
    const f = fixture();
    await f.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);
    failNextTransaction();

    await expect(f.replica.rebuild()).rejects.toMatchObject({
      _tag: "StorageUnavailable",
    });
    await f.synchronize(tips(["c2"]), [historyCommit("c2", ["c1"], 2)]);

    expect(await f.oids(["c2"])).toEqual(["c2", "c1"]);
  });

  it("ignores a synchronization requested while the cache is being cleared", async () => {
    const f = fixture();
    await f.synchronize(tips(["c1"]), [historyCommit("c1", [], 1)]);

    const cleared = f.replica.clear();
    f.replica.synchronize({ socket: f.socket, repositoryId });
    await cleared;

    expect(f.requests).toHaveLength(1);
    expect(await f.oids(["c1"])).toEqual([]);
    expect(f.snapshot().status).toBe("empty");
  });

  it("keeps a moved branch on its stored tip when the synchronization fails", async () => {
    const f = fixture();
    const main = (oid: string) =>
      ({ name: "main", oid, type: "branch" }) as const;
    await f.synchronize(tips(["c1"], [main("c1")]), [
      historyCommit("c1", [], 1),
    ]);

    await f.fail(tips(["c2"], [main("c2")]));

    expect(await f.oids([main("c2")])).toEqual(["c1"]);
    expect(f.snapshot()).toMatchObject({
      synchronization: "stale",
      refTargets: [main("c1")],
    });
  });
});

function fixture(
  environmentId: string = crypto.randomUUID(),
  isOpen: (environmentId: string) => boolean = () => true,
) {
  const snapshots: HistorySnapshot[] = [];
  const requests: SynchronizeRepositoryHistory[] = [];
  let updates: readonly RepositoryHistoryUpdate[] = [];
  let rejection: unknown;
  let afterUpdate = async (_index: number) => {};
  const socket: EnvironmentSocket = {
    environmentId,
    synchronizeHistory: async (request, accept) => {
      requests.push(request);
      for (const [index, update] of updates.entries()) {
        await accept(update);
        await afterUpdate(index);
      }
      if (rejection !== undefined) throw rejection;
    },
    closed: new Promise(() => {}),
  };
  const replica = new HistoryReplica(
    environmentId,
    repositoryId,
    (snapshot) => snapshots.push(snapshot),
    isOpen,
  );
  onTestFinished(() => replica.close());
  const snapshot = () => snapshots.at(-1) ?? replica.snapshot();
  return {
    environmentId,
    replica,
    requests,
    snapshots,
    snapshot,
    socket,
    afterUpdate: (next: (index: number) => Promise<void>) => {
      afterUpdate = next;
    },
    fail: async (
      next: RepositoryHistoryUpdate,
      commits: readonly RepositoryCommit[] = [],
      preview: readonly RepositoryCommit[] = [],
    ) => {
      updates = historyUpdates(next, commits, preview);
      rejection = { _tag: "Unanswered" };
      replica.synchronize({ socket, repositoryId });
      await expect.poll(() => snapshot().synchronization).toBe("stale");
    },
    synchronize: async (
      next: RepositoryHistoryUpdate,
      commits: readonly RepositoryCommit[],
      preview: readonly RepositoryCommit[] = [],
    ) => {
      const count = requests.length;
      rejection = undefined;
      updates = historyUpdates(next, commits, preview);
      replica.synchronize({ socket, repositoryId });
      await expect.poll(() => requests.length).toBe(count + 1);
      await expect.poll(() => snapshot().synchronization).toBe("complete");
    },
    oids: async (roots: readonly (RepositoryHistoryRefTarget | string)[]) => {
      const rows = await replica.rows(historyScope(roots), 0, 100);
      return rows.rows.map(({ commit }) => commit.oid);
    },
  };
}

function failNextTransaction() {
  const transaction = vi
    .spyOn(IDBDatabase.prototype, "transaction")
    .mockImplementationOnce(() => {
      throw new DOMException("Storage failed", "UnknownError");
    });
  onTestFinished(() => transaction.mockRestore());
}

function failRepositoryWrites(full: (write: number) => boolean) {
  const put = IDBObjectStore.prototype.put;
  let writes = 0;
  const failing = vi
    .spyOn(IDBObjectStore.prototype, "put")
    .mockImplementation(function (this: IDBObjectStore, value, key) {
      if (this.name === "repositories" && full(writes++))
        throw new DOMException("Storage is full", "QuotaExceededError");
      return put.call(this, value, key);
    });
  onTestFinished(() => failing.mockRestore());
}

function tips(
  roots: readonly string[],
  refTargets: readonly RepositoryHistoryRefTarget[] = roots.map((oid) => ({
    name: oid,
    oid,
    type: "branch",
  })),
): RepositoryHistoryUpdate {
  return {
    _tag: "RepositoryHistoryTips",
    objectFormat: "sha1",
    rootOids: roots,
    shallowOids: [],
    refTargets,
  };
}

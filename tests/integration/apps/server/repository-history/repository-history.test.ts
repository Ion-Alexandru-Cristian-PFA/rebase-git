import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import type {
  RepositoryCommit,
  RepositoryHistoryTips,
  RepositoryHistoryUpdate,
  SynchronizeRepositoryHistory,
} from "#contracts/repository-history/repository-history.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type GitCommandRunner,
  gitFailed,
} from "#server/adapters/local-git/git-commands.ts";
import {
  cloneRepository,
  commit,
  createRepository,
  fastImport,
  git,
} from "#tests-support/git.ts";
import { openTestServer } from "#tests-support/server.ts";
import { openEnvironmentSocket } from "#web/platform/environment/environment-connection.ts";

const unchanged = { changed: () => {} };

describe("repository history synchronization", () => {
  it.each(["sha1", "sha256"] as const)(
    "streams every %s commit newest first after the tips",
    async (objectFormat) => {
      const history = await openHistory();
      const path = join(history.home, objectFormat);
      await importLinearHistory(path, objectFormat, 300);

      const synchronized = await history.synchronize(path);

      expect(synchronized.tips.objectFormat).toBe(objectFormat);
      expect(synchronized.commits).toHaveLength(300);
      expect(synchronized.commits[0]?.subject).toBe("commit 299");
      expect(synchronized.commits.at(-1)?.subject).toBe("commit 0");
      expect(
        synchronized.commits.every(
          ({ oid }) => oid.length === (objectFormat === "sha1" ? 40 : 64),
        ),
      ).toBe(true);
    },
  );

  it("reads a repository without commits, a remote or a reflog without a failed Git run", async () => {
    const failed: string[] = [];
    const history = await openHistory((local) => ({
      ...local,
      run: async (command) => {
        const output = await local.run(command);
        if (command.expectedExitCodes?.includes(output.exitCode) === false)
          failed.push(command.arguments.join(" "));
        return output;
      },
    }));
    const path = join(history.home, "empty");
    await createRepository(path, { commits: [] });

    const { tips, commits } = await history.synchronize(path);
    await history.readRefs(path);

    expect(tips.refTargets).toEqual([]);
    expect(commits).toEqual([]);
    expect(failed).toEqual([]);
  });

  it("synchronizes refs, stashes, detached linked worktree heads and large messages", async () => {
    const history = await openHistory();
    const path = join(history.home, "complete");
    const linked = join(history.home, "linked");
    await importLinearHistory(path, "sha1", 2);
    await git(path, "checkout", "-b", "side");
    const subject = 'long "message" 😀'.repeat(4_000);
    const message = join(history.home, "large-message.txt");
    await writeFile(message, subject);
    await git(path, "commit", "--allow-empty", "-F", message);
    const side = await git(path, "rev-parse", "HEAD");
    await git(path, "checkout", "main");
    await git(path, "update-ref", "refs/remotes/origin/side", side);
    await git(path, "tag", "snapshot");
    await writeFile(join(path, "stashed.txt"), "stashed");
    await git(path, "add", "stashed.txt");
    await git(path, "stash", "push", "-m", "saved work");
    await git(path, "worktree", "add", "--detach", linked, "main");
    await git(linked, "commit", "--allow-empty", "-m", "detached linked");
    const detached = await git(linked, "rev-parse", "HEAD");
    const stash = await git(path, "stash", "list", "--format=%H");
    const expected = (
      await git(path, "rev-list", "--all", detached, stash)
    ).split("\n");

    const synchronized = await history.synchronize(path);

    expect(new Set(synchronized.commits.map(({ oid }) => oid))).toEqual(
      new Set(expected),
    );
    expect(synchronized.commits.find(({ oid }) => oid === side)?.subject).toBe(
      subject,
    );
    expect(synchronized.tips.refTargets).toContainEqual({
      name: "origin/side",
      oid: side,
      type: "remote-branch",
    });
  });

  it("loads history when the repository has more refs than one response can hold", async () => {
    const history = await openHistory();
    const path = join(history.home, "many refs");
    await importLinearHistory(path, "sha1", 2);
    const head = await git(path, "rev-parse", "HEAD");
    const older = await git(path, "rev-parse", "HEAD~1");
    const names = Array.from(
      { length: 41_000 },
      (_, index) => `origin/topic-${String(index).padStart(5, "0")}`,
    );
    await writeFile(
      join(path, ".git", "packed-refs"),
      [
        "# pack-refs with: peeled fully-peeled sorted ",
        ...names.map((name) => `${older} refs/remotes/${name}`),
        `${older} refs/tags/v1`,
        "",
      ].join("\n"),
    );

    const { tips, commits } = await history.synchronize(path);

    const named = (type: string) =>
      tips.refTargets.filter((ref) => ref.type === type).map((ref) => ref.name);
    expect(named("branch")).toEqual(["main"]);
    expect(named("tag")).toEqual(["v1"]);
    expect(named("remote-branch")).toEqual(names.slice(0, 20_000));
    expect(commits.map(({ oid }) => oid)).toEqual([head, older]);
  });

  it("loads history when the repository has hundreds of stashes", async () => {
    const history = await openHistory();
    const path = join(history.home, "many stashes");
    await importLinearHistory(path, "sha1", 2);
    const stash = await git(path, "rev-parse", "HEAD~1");
    await mkdir(join(path, ".git", "logs", "refs"), { recursive: true });
    await writeFile(join(path, ".git", "refs", "stash"), `${stash}\n`);
    await writeFile(
      join(path, ".git", "logs", "refs", "stash"),
      `${stash} ${stash} Rebase test <rebase@example.test> 1700000000 +0000\tsaved\n`.repeat(
        500,
      ),
    );

    await expect(history.synchronize(path)).resolves.toMatchObject({
      tips: { rootOids: expect.arrayContaining([stash]) },
    });
  });

  it("answers a repository without commits with no tips instead of an error", async () => {
    const history = await openHistory();
    const path = join(history.home, "empty");
    await createRepository(path, { commits: [] });

    const synchronized = await history.synchronize(path);

    expect(synchronized.tips.rootOids).toEqual([]);
    expect(synchronized.tips.refTargets).toEqual([]);
    expect(synchronized.commits).toEqual([]);
  });

  it("keeps nested and octopus merges in topological order", async () => {
    const history = await openHistory();
    const path = join(history.home, "merges");
    await createMergeRepository(path);

    const { commits } = await history.synchronize(path);

    expect(commits[0]?.parents).toHaveLength(3);
    const positions = new Map(commits.map(({ oid }, index) => [oid, index]));
    for (const [index, commit] of commits.entries())
      for (const parent of commit.parents)
        expect(positions.get(parent)).toBeGreaterThan(index);
  });

  it("sends the main line of every checkout ahead of the first full walk", async () => {
    const history = await openHistory();
    const path = join(history.home, "preview");
    const linked = join(history.home, "preview-linked");
    await createMergeRepository(path);
    await git(path, "worktree", "add", "--detach", linked, "main");
    await git(linked, "commit", "--allow-empty", "-m", "linked");

    const first = await history.synchronize(path);
    const second = await history.synchronize(path, first.tips);

    expect(first.preview.map(({ subject }) => subject)).toEqual([
      "linked",
      "octopus",
      "feature merge",
      "main",
      "base",
    ]);
    expect(first.commits).toHaveLength(11);
    expect(second.preview).toEqual([]);
  });

  it("sends only unknown commits and keeps what the reflog still reaches after a force push", async () => {
    const history = await openHistory();
    const path = join(history.home, "incremental");
    await importLinearHistory(path, "sha1", 3);
    const initial = await history.synchronize(path);
    await git(path, "commit", "--allow-empty", "-m", "appended");

    const appended = await history.synchronize(path, initial.tips);

    expect(appended.commits.map(({ subject }) => subject)).toEqual([
      "appended",
    ]);
    await git(path, "reset", "--hard", "HEAD~2");
    await git(path, "commit", "--allow-empty", "-m", "rewritten");

    const rewritten = await history.synchronize(path, appended.tips);

    expect(rewritten.commits.map(({ subject }) => subject)).toEqual([
      "rewritten",
    ]);
    expect(rewritten.tips.refTargets).toContainEqual({
      name: "main",
      oid: await git(path, "rev-parse", "main"),
      type: "branch",
    });
    const collected = await history.synchronize(path, {
      ...rewritten.tips,
      rootOids: ["f".repeat(40)],
    });
    expect(new Set(collected.commits.map(({ subject }) => subject))).toEqual(
      new Set(["rewritten", "appended", "commit 2", "commit 1", "commit 0"]),
    );
  });

  it("answers unchanged tips without walking history", async () => {
    const commands: string[] = [];
    const history = await openHistory((local) => ({
      run: (command) => {
        commands.push(command.arguments[0] ?? "");
        return local.run(command);
      },
      stream: (command) => {
        commands.push(command.arguments[0] ?? "");
        return local.stream(command);
      },
    }));
    const path = join(history.home, "unchanged");
    await importLinearHistory(path, "sha1", 3);
    const initial = await history.synchronize(path);
    commands.length = 0;

    const repeated = await history.synchronize(path, initial.tips);

    expect(repeated.commits).toEqual([]);
    expect(commands).not.toContain("cat-file");
    expect(commands).not.toContain("log");
  });

  it("restores shallow parents and resends history when the boundary moves", async () => {
    const history = await openHistory();
    const source = join(history.home, "shallow-source");
    const clone = join(history.home, "shallow-clone");
    await createRepository(source, { commits: [] });
    for (let index = 0; index < 4; index += 1)
      await git(source, "commit", "--allow-empty", "-m", `commit ${index}`);
    await cloneRepository(pathToFileURL(source).href, clone, "--depth=2");
    const oids = (await git(source, "rev-list", "HEAD")).split("\n");

    const shallow = await history.synchronize(clone);

    expect(shallow.tips.shallowOids).toEqual([oids[1]]);
    expect(shallow.commits.map(({ oid }) => oid)).toEqual(oids.slice(0, 2));
    expect(shallow.commits.at(-1)?.parents).toEqual([oids[2]]);
    expect(shallow.preview).toEqual(shallow.commits);
    await git(clone, "fetch", "--deepen=1");

    const deepened = await history.synchronize(clone, shallow.tips);

    expect(deepened.tips.shallowOids).toEqual([oids[2]]);
    expect(deepened.commits.map(({ oid }) => oid)).toEqual(oids.slice(0, 3));
  });

  it("waits for the browser to store each batch before finishing", async () => {
    const history = await openHistory();
    const path = join(history.home, "backpressure");
    await importLinearHistory(path, "sha1", 1);
    const stored = Promise.withResolvers<void>();
    let finished = false;

    const synchronized = history
      .synchronize(path, undefined, async (update) => {
        if (update._tag === "RepositoryHistoryCommits") await stored.promise;
      })
      .then(() => {
        finished = true;
      });
    await expect.poll(() => history.received()).toBeGreaterThan(1);
    expect(finished).toBe(false);
    stored.resolve();
    await synchronized;
    expect(finished).toBe(true);
  });

  it("interrupts Git when the browser cancels and keeps the socket usable", async () => {
    const started = Promise.withResolvers<void>();
    const interrupted = Promise.withResolvers<void>();
    let hang = true;
    const history = await openHistory((local) => ({
      ...local,
      stream: async function* (command) {
        if (!hang || command.arguments[0] !== "log") {
          yield* local.stream(command);
          return;
        }
        try {
          started.resolve();
          await new Promise((_, reject) =>
            command.signal?.addEventListener("abort", reject, { once: true }),
          );
        } finally {
          interrupted.resolve();
        }
      },
    }));
    const path = join(history.home, "cancel");
    await importLinearHistory(path, "sha1", 1);
    const controller = new AbortController();

    const cancelled = history.synchronize(
      path,
      undefined,
      undefined,
      controller.signal,
    );
    await started.promise;
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ _tag: "Cancelled" });
    await interrupted.promise;
    hang = false;

    expect((await history.synchronize(path)).commits).toHaveLength(1);
  });

  it("reports a Git timeout by its reason alone", async () => {
    const history = await openHistory((local) => ({
      ...local,
      stream: async function* (command) {
        if (command.arguments[0] === "log") throw gitFailed("Timeout");
        yield* local.stream(command);
      },
    }));
    const path = join(history.home, "timeout");
    await importLinearHistory(path, "sha1", 1);

    const failure = await history.synchronize(path).catch((error) => error);

    expect(failure).toEqual({
      _tag: "Rejected",
      failure: { _tag: "GitFailed", reason: "Timeout" },
    });
  });
});

async function openHistory(
  override?: (git: GitCommandRunner) => GitCommandRunner,
) {
  const server = await openTestServer({ git: override });
  const socket = await openEnvironmentSocket(
    server.origin,
    server.owner,
    unchanged,
  );
  const requests = server.requests(server.owner);
  let received = 0;
  return {
    home: server.home,
    received: () => received,
    readRefs: async (path: string) => {
      const { id } = await requests(RepositoryCatalogApi.remember, { path });
      return requests(RepositoryRefsApi.read, { repositoryId: id });
    },
    synchronize: async (
      path: string,
      known?: RepositoryHistoryTips,
      accept?: (update: RepositoryHistoryUpdate) => Promise<void>,
      signal = new AbortController().signal,
    ) => {
      const repository = await requests(RepositoryCatalogApi.remember, {
        path,
      });
      const request: SynchronizeRepositoryHistory = {
        repositoryId: repository.id,
        knownTips: known?.rootOids ?? [],
        shallowOids: known?.shallowOids ?? [],
      };
      const commits: RepositoryCommit[] = [];
      const preview: RepositoryCommit[] = [];
      let tips: RepositoryHistoryTips | undefined;
      await socket.synchronizeHistory(
        request,
        async (update) => {
          received += 1;
          if (update._tag === "RepositoryHistoryTips") tips = update;
          else if (update._tag === "RepositoryHistoryPreview")
            preview.push(...update.commits);
          else commits.push(...update.commits);
          await accept?.(update);
        },
        signal,
      );
      if (tips === undefined) throw new Error("No tips were sent");
      return { tips, commits, preview };
    },
  };
}

async function importLinearHistory(
  path: string,
  objectFormat: "sha1" | "sha256",
  commitCount: number,
) {
  await createRepository(path, { commits: [], objectFormat });
  await fastImport(
    path,
    Array.from({ length: commitCount }, (_, index) =>
      commit(
        "refs/heads/main",
        `commit ${index}`,
        index === 0 ? null : undefined,
        "",
      ),
    ).join(""),
  );
}

async function createMergeRepository(path: string) {
  await createRepository(path, { commits: [] });
  const step = (
    mark: number,
    subject: string,
    from: number | null,
    ...merge: readonly number[]
  ) =>
    commit("refs/heads/main", subject, from === null ? null : `:${from}`, "", {
      mark: `:${mark}`,
      merge: merge.map((parent) => `:${parent}`),
    });
  await fastImport(
    path,
    [
      step(1, "base", null),
      step(2, "feature one", 1),
      step(3, "nested", 2),
      step(4, "feature two", 2),
      step(5, "nested merge", 4, 3),
      step(6, "main", 1),
      step(7, "feature merge", 6, 5),
      step(8, "octo a", 7),
      step(9, "octo b", 7),
      step(10, "octopus", 7, 8, 9),
    ].join(""),
  );
}

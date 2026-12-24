import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  RepositoryOperationsApi,
  type StartOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  commit,
  createRepository,
  expectedCheckout,
  fastImport,
  files,
  git,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

const secrets = "secrets.env";
const main = "refs/heads/main";

async function fixture() {
  const environment = await openTestEnvironment();
  const directory = join(environment.home, "repository");
  await createRepository(directory, { commits: [] });
  await git(directory, "config", "user.name", "Rebase test");
  await git(directory, "config", "user.email", "rebase@example.test");
  await fastImport(
    directory,
    commit(main, "base", null, files({ [secrets]: "shared\n" })) +
      commit("refs/heads/old", "old", ":1", files({ "old.txt": "old\n" })) +
      commit(main, "untrack", ":1", `D ${secrets}\n`, { mark: ":2" }) +
      commit(main, "next", ":2", files({ "next.txt": "next\n" }), {
        mark: ":3",
      }) +
      commit("refs/heads/tracks", "track", ":2", files({ [secrets]: "x\n" })),
  );
  await git(directory, "reset", "--hard");
  await mkdir(join(directory, ".git", "info"), { recursive: true });
  await writeFile(join(directory, ".git", "info", "exclude"), "*.env\n");
  await writeFile(join(directory, secrets), "mine\n");
  const scope = {
    repositoryId: (await environment.remember(directory)).id,
    worktreePath: directory,
  };
  return {
    directory,
    oid: (revision: string) => git(directory, "rev-parse", revision),
    start: async (operation: StartOperation["operation"]) =>
      environment.routes(RepositoryOperationsApi).start({
        ...scope,
        ...(await expectedCheckout(directory)),
        operation,
      }),
    resume: async (action: "continue" | "skip" | "abort" = "continue") => {
      const api = environment.routes(RepositoryOperationsApi);
      const { revision } = await api.read(scope);
      return api.execute({ ...scope, revision, action });
    },
    secrets: () => readFile(join(directory, secrets), "utf8"),
  };
}

type Operation = StartOperation["operation"];

const pick = (
  commits: string[],
  mainline: number | null = null,
): Operation => ({
  _tag: "CherryPick",
  commits,
  mainline,
  result: "commit",
});

describe("operations around untracked files", () => {
  it.each<{
    name: string;
    from: string;
    operation: (commit: string) => Operation;
  }>([
    {
      name: "merge",
      from: "tracks",
      operation: (commit) => ({
        _tag: "Merge",
        source: { ref: null, commit },
        mode: "merge",
      }),
    },
    {
      name: "rebase",
      from: "old",
      operation: (commit) => ({
        _tag: "Rebase",
        onto: { ref: null, commit },
        stash: false,
      }),
    },
    {
      name: "cherry-pick",
      from: "tracks",
      operation: (commit) => ({
        _tag: "CherryPick",
        commits: [commit],
        mainline: null,
        result: "commit",
      }),
    },
    {
      name: "revert",
      from: "main~1",
      operation: (commit) => ({
        _tag: "Revert",
        commits: [commit],
        mainline: null,
        commit: true,
      }),
    },
  ])(
    "refuses a $name that would overwrite one",
    async ({ from, operation }) => {
      const f = await fixture();
      const head = await f.oid("HEAD");

      await expect(f.start(operation(await f.oid(from)))).rejects.toMatchObject(
        { reason: "WouldOverwrite", paths: [secrets] },
      );

      expect(await f.secrets()).toBe("mine\n");
      expect(await f.oid("HEAD")).toBe(head);
    },
  );

  it("merges a branch that still has the untouched file", async () => {
    const f = await fixture();

    await expect(
      f.start({
        _tag: "Merge",
        source: { ref: "old", commit: await f.oid("old") },
        mode: "merge",
      }),
    ).resolves.toMatchObject({ outcome: "Committed" });

    expect(await f.secrets()).toBe("mine\n");
  });

  it("picks a rename that only changes the case", async () => {
    const f = await fixture();
    await git(f.directory, "switch", "-c", "renamed");
    await git(f.directory, "mv", "next.txt", "Next.txt");
    await git(f.directory, "commit", "--message", "rename");
    await git(f.directory, "switch", "main");

    await expect(
      f.start(pick([await f.oid("renamed")])),
    ).resolves.toMatchObject({ outcome: "Committed" });

    expect(await git(f.directory, "ls-files")).toContain("Next.txt");
  });

  it("refuses a file that an earlier picked commit makes Git ignore", async () => {
    const f = await fixture();
    await fastImport(
      f.directory,
      commit(
        "refs/heads/picks",
        "ignore",
        main,
        files({ ".gitignore": "notes.txt\n" }),
        { mark: ":1" },
      ) +
        commit(
          "refs/heads/picks",
          "track",
          ":1",
          files({ "notes.txt": "x\n" }),
        ),
    );
    await writeFile(join(f.directory, "notes.txt"), "mine\n");

    await expect(
      f.start(pick([await f.oid("picks~1"), await f.oid("picks")])),
    ).rejects.toMatchObject({ reason: "WouldOverwrite", paths: ["notes.txt"] });

    expect(await readFile(join(f.directory, "notes.txt"), "utf8")).toBe(
      "mine\n",
    );
  });

  it("refuses to continue over a file created while paused", async () => {
    const f = await fixture();
    await rm(join(f.directory, secrets));
    await fastImport(
      f.directory,
      commit(
        "refs/heads/picks",
        "conflict",
        "main~1",
        files({ "next.txt": "x\n" }),
        {
          mark: ":1",
        },
      ) +
        commit("refs/heads/picks", "track", ":1", files({ [secrets]: "x\n" })),
    );
    await f.start(pick([await f.oid("picks~1"), await f.oid("picks")]));
    await writeFile(join(f.directory, "next.txt"), "resolved\n");
    await git(f.directory, "add", "next.txt");
    await writeFile(join(f.directory, secrets), "mine\n");

    await expect(f.resume()).rejects.toMatchObject({
      reason: "WouldOverwrite",
      paths: [secrets],
    });
    expect(await f.secrets()).toBe("mine\n");

    await rm(join(f.directory, secrets));
    expect((await f.resume()).kind).toBe("idle");
  });

  it.each(["skip", "abort"] as const)(
    "refuses to %s over a file recreated while paused",
    async (action) => {
      const f = await fixture();
      await git(f.directory, "switch", "-c", "work", "old");
      await fastImport(
        f.directory,
        commit(
          "refs/heads/picks",
          "conflict",
          "old",
          `D ${secrets}\n${files({ "old.txt": "theirs\n" })}`,
        ),
      );
      await writeFile(join(f.directory, "old.txt"), "ours\n");
      await git(f.directory, "commit", "--all", "--message", "ours");
      await f.start(pick([await f.oid("picks")]));
      await writeFile(join(f.directory, secrets), "mine\n");

      await expect(f.resume(action)).rejects.toMatchObject({
        reason: "WouldOverwrite",
        paths: [secrets],
      });
      expect(await f.secrets()).toBe("mine\n");

      await rm(join(f.directory, secrets));
      expect((await f.resume(action)).kind).toBe("idle");
      expect(await f.secrets()).toBe("shared\n");
    },
  );

  it("refuses to stash a folder that replaced a file", async () => {
    const f = await fixture();
    await rm(join(f.directory, "next.txt"));
    await mkdir(join(f.directory, "next.txt"));
    await writeFile(join(f.directory, "next.txt", "new.txt"), "mine\n");

    await expect(
      f.start({
        _tag: "Rebase",
        onto: { ref: null, commit: await f.oid("tracks~1") },
        stash: true,
      }),
    ).rejects.toMatchObject({
      reason: "WouldOverwrite",
      paths: ["next.txt/new.txt"],
    });

    expect(
      await readFile(join(f.directory, "next.txt", "new.txt"), "utf8"),
    ).toBe("mine\n");
  });

  it("refuses to continue over a file that a later merge brings", async () => {
    const f = await fixture();
    await rm(join(f.directory, secrets));
    const work = "refs/heads/work";
    await fastImport(
      f.directory,
      commit(work, "conflict", "main~1", files({ "next.txt": "x\n" }), {
        mark: ":1",
      }) +
        commit(
          "refs/heads/side",
          "side",
          "main~1",
          files({ [secrets]: "x\n" }),
          {
            mark: ":2",
          },
        ) +
        commit(work, "merge", ":1", files({ [secrets]: "x\n" }), {
          merge: ":2",
        }),
    );
    await git(f.directory, "switch", "work");
    await git(f.directory, "rebase", "--rebase-merges", "main").catch(
      () => undefined,
    );
    await rm(join(f.directory, secrets), { force: true });
    await writeFile(join(f.directory, "next.txt"), "resolved\n");
    await git(f.directory, "add", "next.txt");
    await writeFile(join(f.directory, secrets), "mine\n");

    await expect(f.resume()).rejects.toMatchObject({
      reason: "WouldOverwrite",
      paths: [secrets],
    });
    expect(await f.secrets()).toBe("mine\n");
  });

  it("picks a merge whose other parent lacks the file", async () => {
    const f = await fixture();
    await fastImport(
      f.directory,
      commit("refs/heads/side", "side", main, files({ "side.txt": "x\n" }), {
        mark: ":1",
      }) +
        commit(
          "refs/heads/merged",
          "merge",
          "tracks",
          files({ "side.txt": "x\n" }),
          {
            merge: ":1",
          },
        ),
    );

    await expect(
      f.start(pick([await f.oid("merged")], 1)),
    ).resolves.toMatchObject({ outcome: "Committed" });

    expect(await f.secrets()).toBe("mine\n");
  });

  it("rebases when the commits that touch the file are dropped", async () => {
    const f = await fixture();
    const work = "refs/heads/work";
    await fastImport(
      f.directory,
      commit(work, "track", main, files({ [secrets]: "x\n" }), { mark: ":1" }) +
        commit(work, "untrack", ":1", `D ${secrets}\n`, { mark: ":2" }) +
        commit(work, "keep", ":2", files({ "keep.txt": "x\n" })),
    );
    await git(f.directory, "switch", "work");
    const step = async (revision: string, action: "pick" | "drop") => ({
      commit: await f.oid(revision),
      action,
      message: null,
    });

    await expect(
      f.start({
        _tag: "Rebase",
        onto: { ref: null, commit: await f.oid("main") },
        stash: false,
        plan: [
          await step("work~2", "drop"),
          await step("work~1", "drop"),
          await step("work", "pick"),
        ],
      }),
    ).resolves.toMatchObject({ outcome: "Rebased" });

    expect(await f.secrets()).toBe("mine\n");
  });

  it.runIf(process.platform === "linux")(
    "refuses a file whose name is not valid UTF-8",
    async () => {
      const f = await fixture();
      await fastImport(
        f.directory,
        commit(
          "refs/heads/latin",
          "latin",
          main,
          'M 100644 inline "caf\\351.env"\ndata 2\nx\n',
        ),
      );
      const path = Buffer.concat([
        Buffer.from(join(f.directory, "caf")),
        Buffer.from([0xe9]),
        Buffer.from(".env"),
      ]);
      await writeFile(path, "mine\n");

      await expect(f.start(pick([await f.oid("latin")]))).rejects.toMatchObject(
        { reason: "WouldOverwrite" },
      );

      expect(await readFile(path, "utf8")).toBe("mine\n");
    },
  );
});

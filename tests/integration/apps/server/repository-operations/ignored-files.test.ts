import { mkdir, readFile, writeFile } from "node:fs/promises";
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
    secrets: () => readFile(join(directory, secrets), "utf8"),
  };
}

type Operation = StartOperation["operation"];

describe("operations around ignored files", () => {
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
});

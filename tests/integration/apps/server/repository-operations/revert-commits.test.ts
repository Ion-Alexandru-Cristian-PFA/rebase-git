import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  type OperationAction,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  createRevertRepository,
  expectedCheckout,
} from "#tests-support/git.ts";
import { interruptGit, openTestEnvironment } from "#tests-support/server.ts";

async function fixture(wrap?: (runner: GitCommandRunner) => GitCommandRunner) {
  const environment = await openTestEnvironment({ git: wrap });
  const { directory, git } = await createRevertRepository(environment.home);
  const repositoryId = (await environment.remember(directory)).id;
  const service = environment.routes(RepositoryOperationsApi);
  const scope = { repositoryId, worktreePath: directory };
  const output = async (...args: string[]) =>
    (await git(...args)).stdout.trim();
  return {
    directory,
    output,
    oid: (revision: string) => output("rev-parse", revision),
    file: (path: string) =>
      readFile(join(directory, path), "utf8").catch(() => null),
    revert: async (
      commits: readonly string[],
      commit = true,
      mainline: number | null = null,
    ) =>
      service.start({
        ...scope,
        ...(await expectedCheckout(directory)),
        operation: { _tag: "Revert", commits, mainline, commit },
      }),
    recover: async (action: OperationAction) =>
      service.execute({
        ...scope,
        revision: (await service.read(scope)).revision,
        action,
      }),
  };
}

describe("revert commits", () => {
  it("adds one revert commit per selection on top of the unchanged history", async () => {
    const f = await fixture();
    const head = await f.oid("HEAD");
    const [changeA, addB] = [await f.oid("HEAD~3"), await f.oid("HEAD~4")];

    const { outcome, operation } = await f.revert([changeA, addB]);

    expect(outcome).toBe("Committed");
    expect(operation.kind).toBe("idle");
    expect(await f.output("log", "--format=%s", "-2")).toBe(
      'Revert "add b"\nRevert "change a"',
    );
    expect(await f.oid("HEAD~2")).toBe(head);
    expect(await f.file("a.txt")).toBe("a\n");
    expect(await f.file("b.txt")).toBeNull();
  });

  it("reverts a merge against the chosen parent and refuses to choose one itself", async () => {
    const f = await fixture();
    const merge = await f.oid("HEAD~2");

    await expect(f.revert([merge])).rejects.toMatchObject({
      reason: "Incompatible",
      detail: "Choose a parent for the merge commit.",
    });
    await f.revert([merge], true, 1);
    expect(await f.file("c.txt")).toBeNull();
    expect(await f.file("a.txt")).toBe("a2\n");

    await f.output("reset", "--hard", "HEAD~1");
    await f.revert([merge], true, 2);
    expect(await f.file("c.txt")).toBe("c\n");
    expect(await f.file("a.txt")).toBe("a\n");
  });

  it("stages the undo as ordinary changes without leaving a revert open", async () => {
    const f = await fixture();
    const head = await f.oid("HEAD");

    const started = await f.revert(
      [await f.oid("HEAD~3"), await f.oid("HEAD~4")],
      false,
    );

    expect(started).toMatchObject({
      outcome: "Staged",
      operation: { kind: "idle" },
    });
    expect(await f.oid("HEAD")).toBe(head);
    expect(await f.output("diff", "--cached", "--name-status")).toBe(
      "M\ta.txt\nD\tb.txt",
    );
  });

  it("refuses to stage a revert on top of staged changes that aborting it would reset", async () => {
    const f = await fixture();
    await writeFile(join(f.directory, "staged.txt"), "staged\n");
    await f.output("add", "staged.txt");

    await expect(
      f.revert([await f.oid("HEAD~1")], false),
    ).rejects.toMatchObject({
      reason: "Incompatible",
      detail: "Commit or unstage the staged changes first.",
    });
    expect(await f.output("status", "--porcelain")).toBe("A  staged.txt");
  });

  it.each([
    { selection: "one commit", commits: ["HEAD~1"], staged: "file.txt" },
    {
      selection: "more commits after the conflict",
      commits: ["HEAD~1", "HEAD~3"],
      staged: "a.txt\nfile.txt",
    },
  ])(
    "only stages a conflicting stage-only revert of $selection when it continues",
    async ({ commits, staged }) => {
      const f = await fixture();
      const head = await f.oid("HEAD");

      await expect(
        f.revert(await Promise.all(commits.map(f.oid)), false),
      ).resolves.toMatchObject({
        outcome: "Stopped",
        operation: { kind: "revert", phase: "conflicts", stagesOnly: true },
      });
      await writeFile(join(f.directory, "file.txt"), "resolved\n");
      await f.output("add", "file.txt");

      expect((await f.recover("continue")).kind).toBe("idle");
      expect(await f.oid("HEAD")).toBe(head);
      expect(await f.output("diff", "--cached", "--name-only")).toBe(staged);
    },
  );

  it("hands a conflict to the operation lifecycle and aborts back to the start", async () => {
    const f = await fixture();
    const head = await f.oid("HEAD");

    const started = await f.revert([await f.oid("HEAD~1")]);

    expect(started).toMatchObject({
      outcome: "Stopped",
      operation: {
        kind: "revert",
        phase: "conflicts",
        unresolvedPaths: ["file.txt"],
      },
    });
    expect((await f.recover("abort")).kind).toBe("idle");
    expect(await f.oid("HEAD")).toBe(head);
  });

  it("reports a hook that stops the revert and leaves it for recovery", async () => {
    const f = await fixture();
    await writeFile(
      join(f.directory, ".git", "hooks", "prepare-commit-msg"),
      "#!/bin/sh\necho 'hook says no' >&2\nexit 1\n",
      { mode: 0o755 },
    );

    await expect(
      f.revert([await f.oid("HEAD~3"), await f.oid("HEAD~4")]),
    ).rejects.toMatchObject({ reason: "HookFailed" });

    expect((await f.recover("abort")).kind).toBe("idle");
  });

  it("reports a revert Git committed before it stopped as done and one it never ran as a Git failure", async () => {
    const applied = await fixture(interruptGit("revert", true));
    await expect(
      applied.revert([await applied.oid("HEAD~4")]),
    ).resolves.toMatchObject({ outcome: "Committed" });
    expect(await applied.file("b.txt")).toBeNull();

    const untouched = await fixture(interruptGit("revert", false));
    const head = await untouched.oid("HEAD");
    await expect(
      untouched.revert([await untouched.oid("HEAD~4")], false),
    ).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "GitFailed",
    });
    expect(await untouched.oid("HEAD")).toBe(head);
    expect(await untouched.output("status", "--porcelain")).toBe("");
  });

  it("rejects an already undone commit and a commit outside the branch", async () => {
    const f = await fixture();
    const addB = await f.oid("HEAD~4");
    await f.revert([addB]);
    const head = await f.oid("HEAD");

    await expect(f.revert([addB])).rejects.toMatchObject({ reason: "Empty" });
    await expect(f.revert([addB], false)).rejects.toMatchObject({
      reason: "Empty",
    });
    await expect(f.revert([await f.oid("elsewhere")])).rejects.toMatchObject({
      reason: "Incompatible",
    });
    expect(await f.oid("HEAD")).toBe(head);
  });
});

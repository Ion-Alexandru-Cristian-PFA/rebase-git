import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  type MovedHead,
  type OperationAction,
  RepositoryOperationsApi,
  type StartOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { ResetMode } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import {
  createRebaseRepository,
  expectedCheckout,
  git,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

describe("undoing a history change", () => {
  it("puts the branch back after a drop and keeps edits made since", async () => {
    const f = await fixture();
    const moved = await f.drop("topic~2");
    await writeFile(join(f.directory, "shared.txt"), "edited since\n");
    await writeFile(join(f.directory, "new.txt"), "new\n");
    await git(f.directory, "add", "new.txt");

    await expect(f.undo(moved)).resolves.toEqual({ onUpstream: 0 });

    expect(await f.tip("topic")).toBe(moved.from);
    expect(await git(f.directory, "symbolic-ref", "--short", "HEAD")).toBe(
      "topic",
    );
    expect(await f.file("one.txt")).not.toBeNull();
    expect(await git(f.directory, "status", "--porcelain")).toBe(
      "A  new.txt\n M shared.txt",
    );
  });

  it("changes nothing when the branch moved, another one is checked out or a file is in the way", async () => {
    const f = await fixture();
    const moved = await f.drop("topic~2");
    await writeFile(join(f.directory, "one.txt"), "mine\n");
    await writeFile(join(f.directory, ".git", "info", "exclude"), "one.txt\n");
    await expect(f.undo(moved)).rejects.toMatchObject({
      reason: "WouldOverwrite",
      paths: ["one.txt"],
    });
    expect(await f.file("one.txt")).toBe("mine\n");

    await git(f.directory, "switch", "-c", "other");
    await expect(f.undo(moved)).rejects.toMatchObject({
      reason: "Incompatible",
    });
    await git(f.directory, "switch", "topic");
    await git(f.directory, "commit", "--allow-empty", "-m", "later");
    const later = await f.tip("topic");
    await expect(f.undo(moved)).rejects.toMatchObject({ reason: "Stale" });
    expect(await f.tip("topic")).toBe(later);
  });

  it("counts undone commits that are on the remote branch by now", async () => {
    const f = await fixture();
    const moved = await f.drop("topic~2");
    await git(f.directory, "remote", "add", "origin", f.directory);
    await git(f.directory, "update-ref", "refs/remotes/origin/topic", moved.to);
    await git(f.directory, "branch", "--set-upstream-to=origin/topic");

    await expect(f.undo(moved)).resolves.toEqual({ onUpstream: 2 });
  });

  it.each<ResetMode>(["soft", "mixed"])(
    "takes back a %s reset with nothing left to commit",
    async (mode) => {
      const f = await fixture();
      const from = await f.tip("topic");
      await git(f.directory, "reset", `--${mode}`, "--quiet", "HEAD~1");
      const to = await f.tip("topic");

      await f.undo({ branch: "topic", from, to }, mode);

      expect(await f.tip("topic")).toBe(from);
      expect(await git(f.directory, "status", "--porcelain")).toBe("");
    },
  );

  it("refuses to unstage what was staged after a reset that kept changes unstaged", async () => {
    const f = await fixture();
    const from = await f.tip("topic");
    await git(f.directory, "reset", "--mixed", "--quiet", "HEAD~1");
    const to = await f.tip("topic");
    await git(f.directory, "add", "shared.txt");

    await expect(
      f.undo({ branch: "topic", from, to }, "mixed"),
    ).rejects.toMatchObject({ reason: "Incompatible" });
    expect(await f.tip("topic")).toBe(to);
  });

  it("goes back to before a rebase that was continued after a conflict", async () => {
    const f = await fixture();
    const from = await f.tip("topic");
    const stopped = await f.start({
      _tag: "Rebase",
      onto: { ref: "main", commit: await f.tip("main") },
      stash: false,
    });
    expect(stopped.outcome).toBe("Stopped");
    for (const path of stopped.operation.unresolvedPaths)
      await writeFile(join(f.directory, path), "resolved\n");
    await git(f.directory, "add", ".");

    const { kind, moved } = await f.execute("continue");

    expect(kind).toBe("idle");
    expect(moved).toEqual({
      branch: "topic",
      from,
      to: await f.tip("topic"),
    });
    await f.undo(moved as MovedHead);
    expect(await f.tip("topic")).toBe(from);
  });
});

async function fixture() {
  const environment = await openTestEnvironment();
  const directory = await createRebaseRepository(environment.home);
  const repositoryId = (await environment.remember(directory)).id;
  const routes = environment.routes(RepositoryOperationsApi);
  const scope = { repositoryId, worktreePath: directory };
  const tip = (ref: string) => git(directory, "rev-parse", ref);
  const start = async (operation: StartOperation["operation"]) =>
    routes.start({
      ...scope,
      ...(await expectedCheckout(directory)),
      operation,
    });
  return {
    directory,
    tip,
    start,
    file: (path: string) =>
      readFile(join(directory, path), "utf8").catch(() => null),
    drop: async (dropped: string) => {
      const oid = await tip(dropped);
      const commits = (
        await git(directory, "rev-list", "--reverse", `${oid}^..topic`)
      ).split("\n");
      const { moved } = await start({
        _tag: "Rebase",
        onto: { ref: null, commit: await tip(`${oid}^`) },
        stash: false,
        plan: commits.map((commit) => ({
          commit,
          action: commit === oid ? "drop" : "pick",
          message: null,
        })),
      });
      if (moved === undefined) throw new Error("The drop moved nothing.");
      return moved;
    },
    undo: (moved: MovedHead, mode: ResetMode = "hard") =>
      routes.undo({ ...scope, ...moved, mode }),
    execute: async (action: OperationAction) =>
      routes.execute({
        ...scope,
        revision: (await routes.read(scope)).revision,
        action,
      }),
  };
}

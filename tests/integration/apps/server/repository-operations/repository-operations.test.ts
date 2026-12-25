import { execFile } from "node:child_process";
import { chmod, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vite-plus/test";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type OperationAction,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  createDivergedRepository,
  createRepository,
  git,
  startConflict,
} from "#tests-support/git.ts";
import { interruptGit, openTestEnvironment } from "#tests-support/server.ts";

const exec = promisify(execFile);

async function fixture() {
  let wrap: ((runner: GitCommandRunner) => GitCommandRunner) | undefined;
  const environment = await openTestEnvironment({
    git: (runner) => ({
      ...runner,
      run: (command) => (wrap?.(runner) ?? runner).run(command),
    }),
  });
  const { directory, git } = await createDivergedRepository(environment.home);
  const repositoryId = (await environment.remember(directory)).id;
  const service = environment.routes(RepositoryOperationsApi);
  const scope = { repositoryId, worktreePath: directory };
  const read = () => service.read(scope);
  const execute = async (action: OperationAction) =>
    service.execute({ ...scope, revision: (await read()).revision, action });
  return {
    directory,
    git,
    service,
    scope,
    read,
    changes: () =>
      environment.routes(RepositoryChangesApi).read({ ...scope, amend: false }),
    execute,
    interruptGit: (command: string, applied: boolean) => {
      wrap = interruptGit(command, applied);
    },
  };
}

async function submoduleFixture() {
  const f = await fixture();
  const library = join(f.directory, "library");
  await createRepository(library, { commits: ["one", "two"] });
  const checkout = (revision: string) =>
    git(library, "checkout", "--quiet", "--detach", revision);
  const change = async (text: string) => {
    await writeFile(join(f.directory, "file.txt"), text);
    await f.git("commit", "--all", "-m", text);
  };
  await checkout("main~1");
  await f.git("add", "library");
  await f.git("commit", "-m", "add a library");
  await f.git("switch", "-C", "topic");
  await checkout("main");
  await change("topic library\n");
  await f.git("switch", "main");
  await checkout("main~1");
  await change("main library\n");
  return { ...f, library, checkout };
}

describe("Git operation recovery", () => {
  it.each(["merge", "rebase", "cherry-pick", "revert"] as const)(
    "discovers and aborts an external %s",
    async (kind) => {
      const f = await fixture();
      expect((await f.read()).kind).toBe("idle");
      await startConflict(f.git, kind);
      const state = await f.read();
      expect(state.kind).toBe(kind);
      expect(state.unresolvedPaths).toEqual(["file.txt"]);
      expect(state.actions.find((a) => a.action === "continue")?.enabled).toBe(
        false,
      );
      expect(state.actions.some((a) => a.action === "skip")).toBe(
        kind !== "merge",
      );
      expect((await f.execute("abort")).kind).toBe("idle");
    },
  );

  it.each(["cherry-pick", "revert"] as const)(
    "discovers and aborts an external %s in a repository that stores refs in reftables",
    async (kind) => {
      vi.stubEnv("GIT_DEFAULT_REF_FORMAT", "reftable");
      const f = await fixture();
      const linked = join(f.scope.worktreePath, "..", "linked worktree");
      await f.git("worktree", "add", "-b", "linked", linked);
      await f.git("branch", "CHERRY_PICK_HEAD");
      await f.git("tag", "REVERT_HEAD");
      expect(await f.read()).toMatchObject({ kind: "idle", branch: "main" });

      await startConflict(f.git, kind);

      expect(await f.read()).toMatchObject({
        kind,
        branch: "main",
        unresolvedPaths: ["file.txt"],
      });
      expect(
        await f.service.read({ ...f.scope, worktreePath: linked }),
      ).toMatchObject({ kind: "idle", branch: "linked" });
      expect((await f.execute("abort")).kind).toBe("idle");
    },
  );

  it("continues a resolved merge without the inherited editor and rejects stale requests", async () => {
    vi.stubEnv("GIT_EDITOR", "false");
    const f = await fixture();
    await startConflict(f.git, "merge");
    const conflicted = await f.read();
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    const stale = (action: OperationAction) =>
      f.service.execute({
        ...f.scope,
        revision: conflicted.revision,
        action,
      });
    await expect(stale("abort")).rejects.toMatchObject({ reason: "Stale" });
    await f.git("add", ".");
    await expect(stale("continue")).rejects.toMatchObject({ reason: "Stale" });
    expect((await f.execute("continue")).kind).toBe("idle");
    expect(
      (await f.git("rev-list", "--parents", "-n", "1", "HEAD")).stdout
        .trim()
        .split(" "),
    ).toHaveLength(3);
  });

  it.each(["merge", "rebase", "cherry-pick", "revert"] as const)(
    "finishes a %s with an edited message, keeping lines that look like comments",
    async (kind) => {
      const f = await fixture();
      await startConflict(f.git, kind);
      await writeFile(join(f.directory, "file.txt"), "resolved\n");
      await f.git("add", ".");
      const { message, revision } = await f.read();
      expect(message).not.toMatch(/Conflicts|^#/m);
      expect(message).toMatch(/^\S/);

      const edited = "#12 Resolve by hand\n\n# Kept as written";
      const { kind: after } = await f.service.execute({
        ...f.scope,
        revision,
        action: "continue",
        message: edited,
      });

      expect(after).toBe("idle");
      expect((await f.git("log", "-1", "--format=%B")).stdout.trim()).toBe(
        edited,
      );
    },
  );

  it("does not finish a merge while files it changed are unstaged, but allows unrelated edits", async () => {
    const f = await fixture();
    const file = (name: string) => join(f.directory, name);
    await writeFile(file("unrelated.txt"), "base\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "unrelated");
    await f.git("switch", "topic");
    await writeFile(file("added.txt"), "topic\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "add a file");
    await f.git("switch", "main");
    await writeFile(file("unrelated.txt"), "local\n");
    await startConflict(f.git, "merge");
    await writeFile(file("file.txt"), "resolved\n");
    await f.git("add", "file.txt");
    const proceed = async () =>
      (await f.read()).actions.find((a) => a.action === "continue");
    expect(await proceed()).toMatchObject({ enabled: true });

    await f.git("reset", "--quiet", "--", "added.txt");
    expect(await proceed()).toMatchObject({
      enabled: false,
      reason:
        "1 file from the merge has unstaged changes. Stage them to continue.",
    });
    await f.git("reset", "--quiet", "--", ".");
    expect(await proceed()).toMatchObject({
      reason:
        "2 files from the merge have unstaged changes. Stage them to continue.",
    });
    await expect(f.execute("continue")).rejects.toMatchObject({
      reason: "Incompatible",
    });

    await f.git("add", "file.txt", "added.txt");
    expect((await f.execute("continue")).kind).toBe("idle");
    expect((await f.git("status", "--porcelain")).stdout.trim()).toBe(
      "M unrelated.txt",
    );
  });

  it.each([
    { strategy: "ort", unrelated: true },
    { strategy: "resolve", unrelated: false },
  ])(
    "waits for a resolution that keeps the version of HEAD with the $strategy strategy",
    async ({ strategy, unrelated }) => {
      const f = await fixture();
      const file = (name: string) => join(f.directory, name);
      await writeFile(file("same.txt"), "base\n");
      await writeFile(file("gone.txt"), "base\n");
      await f.git("add", ".");
      await f.git("commit", "-m", "shared files");
      await f.git("switch", "-c", "deletes");
      await f.git("rm", "gone.txt");
      await writeFile(file("same.txt"), "same\n");
      await f.git("commit", "-am", "delete a file");
      await f.git("switch", "main");
      await writeFile(file("gone.txt"), "main\n");
      await writeFile(file("same.txt"), "same\n");
      await f.git("commit", "-am", "keep the file");
      if (unrelated) await writeFile(file("same.txt"), "local\n");
      await expect(
        f.git("merge", "-s", strategy, "deletes"),
      ).rejects.toBeDefined();
      await f.git("add", "gone.txt");
      if (!unrelated) await writeFile(file("same.txt"), "local\n");
      const proceed = async () =>
        (await f.read()).actions.find((a) => a.action === "continue");
      expect(await proceed()).toMatchObject({ enabled: true });

      await writeFile(file("gone.txt"), "resolved\n");
      await f.git("add", "gone.txt");
      await f.git("restore", "--staged", "gone.txt");
      expect(await proceed()).toMatchObject({
        enabled: false,
        reason:
          "1 file from the merge has unstaged changes. Stage them to continue.",
      });

      await f.git("add", "gone.txt");
      expect((await f.execute("continue")).kind).toBe("idle");
    },
  );

  it("waits for a cherry-pick that wrote no merge result until its files are staged", async () => {
    const f = await fixture();
    await f.git("switch", "topic");
    await writeFile(join(f.directory, "added.txt"), "topic\n");
    await f.git("add", ".");
    await f.git("commit", "--amend", "--no-edit");
    await f.git("switch", "main");
    await expect(
      f.git("cherry-pick", "--strategy=resolve", "topic"),
    ).rejects.toBeDefined();
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    await f.git("add", "file.txt");
    await f.git("restore", "--staged", "added.txt");

    expect(await f.read()).toMatchObject({
      phase: "ready",
      actions: [
        {
          enabled: false,
          reason:
            "1 file from the cherry-pick has unstaged changes. Stage them to continue.",
        },
        { action: "skip" },
        { action: "abort" },
      ],
    });
  });

  it.each(["cherry-pick", "revert"] as const)(
    "asks to stage the resolution instead of skipping a %s whose only file is unstaged",
    async (kind) => {
      const f = await fixture();
      await startConflict(f.git, kind);
      await writeFile(join(f.directory, "file.txt"), "resolved\n");
      await f.git("add", "file.txt");
      await f.git("restore", "--staged", "file.txt");

      expect(await f.read()).toMatchObject({
        phase: "ready",
        actions: [
          {
            enabled: false,
            reason: `1 file from the ${kind} has unstaged changes. Stage them to continue.`,
          },
          { action: "skip" },
          { action: "abort" },
        ],
      });

      await f.git("restore", "file.txt");
      expect((await f.read()).phase).toBe("empty");
    },
  );

  it.each([
    {
      kind: "rebase",
      start: ["rebase", "--apply", "main"],
      reason: "Stage your changes before continuing the rebase.",
    },
    {
      kind: "am",
      start: ["am", "--3way", "topic.patch"],
      reason:
        "1 file from the patch has unstaged changes. Stage them to continue.",
    },
    {
      kind: "cherry-pick",
      start: [
        "cherry-pick",
        "--no-commit",
        "--strategy=resolve",
        "topic",
        "later",
      ],
      reason:
        "1 file from the cherry-pick has unstaged changes. Stage them to continue.",
    },
  ])(
    "does not finish $start while a file it adds is unstaged",
    async ({ kind, start, reason }) => {
      const f = await fixture();
      await f.git("switch", "topic");
      await writeFile(join(f.directory, "added.txt"), "topic\n");
      await f.git("add", ".");
      await f.git("commit", "--amend", "--no-edit");
      await f.git("switch", "-c", "later");
      await f.git("commit", "--allow-empty", "-m", "later");
      await f.git("switch", kind === "rebase" ? "topic" : "main");
      if (kind === "am")
        await f.git("format-patch", "-1", "--output=topic.patch", "topic");
      await expect(f.git(...start)).rejects.toBeDefined();
      await writeFile(join(f.directory, "file.txt"), "resolved\n");
      await f.git("add", "file.txt");
      await f.git("restore", "--staged", "added.txt");

      expect(await f.read()).toMatchObject({
        kind,
        phase: "ready",
        actions: expect.arrayContaining([
          { action: "continue", enabled: false, reason },
        ]),
      });
    },
  );

  it("does not finish a rebase step while a file it adds is unstaged", async () => {
    const f = await fixture();
    await f.git("switch", "topic");
    await writeFile(join(f.directory, "added.txt"), "topic\n");
    await f.git("add", ".");
    await f.git("commit", "--amend", "--no-edit");
    await expect(f.git("rebase", "main")).rejects.toBeDefined();
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    await f.git("add", "file.txt");
    await f.git("restore", "--staged", "added.txt");
    const proceed = async () =>
      (await f.read()).actions.find((a) => a.action === "continue");
    expect(await proceed()).toMatchObject({
      enabled: false,
      reason: "Stage your changes before continuing the rebase.",
    });

    await f.git("add", "added.txt");
    expect((await f.execute("continue")).kind).toBe("idle");
  });

  it("counts a submodule commit left out of a merge but not an outdated or edited checkout", async () => {
    const f = await submoduleFixture();
    await expect(f.git("merge", "topic")).rejects.toBeDefined();
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    await f.git("add", "file.txt");
    const proceed = async () =>
      (await f.read()).actions.find((a) => a.action === "continue");
    expect(await proceed()).toMatchObject({ enabled: true });

    await f.git("restore", "--staged", "library");
    await f.checkout("main");
    expect(await proceed()).toMatchObject({
      enabled: false,
      reason:
        "1 file from the merge has unstaged changes. Stage them to continue.",
    });

    await f.git("add", "library");
    await writeFile(join(f.library, "code.txt"), "local\n");
    expect(await proceed()).toMatchObject({ enabled: true });
  });

  it("continues a rebase whose submodule checkout is behind the rebased commit", async () => {
    const f = await submoduleFixture();
    await f.git("switch", "topic");
    await expect(f.git("rebase", "main")).rejects.toBeDefined();
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    await f.git("add", "file.txt");

    expect((await f.execute("continue")).kind).toBe("idle");
  });

  it("does not finish a rebase step while the submodule commit it brings is unstaged, even when Git ignores submodules", async () => {
    const f = await submoduleFixture();
    await f.git("config", "diff.ignoreSubmodules", "all");
    await f.git("switch", "topic");
    await expect(f.git("rebase", "main")).rejects.toBeDefined();
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    await f.git("add", "file.txt");
    await f.checkout("main");
    await f.git("restore", "--staged", "library");
    const proceed = async () =>
      (await f.read()).actions.find((a) => a.action === "continue");
    expect(await proceed()).toMatchObject({
      enabled: false,
      reason: "Stage your changes before continuing the rebase.",
    });
    expect((await f.changes()).unstaged.map(({ path }) => path)).toEqual([
      "library",
    ]);

    await f.git("add", "library");
    expect((await f.execute("continue")).kind).toBe("idle");
  });

  it("identifies what Continue records by the staged content, not by when it was staged", async () => {
    const f = await fixture();
    await startConflict(f.git, "merge");
    const file = join(f.directory, "file.txt");
    await writeFile(file, "resolved\n");
    await f.git("add", "file.txt");
    const reviewed = await f.read();

    await writeFile(file, "other\n");
    await f.git("add", "file.txt");
    expect((await f.read()).staged).not.toBe(reviewed.staged);

    await writeFile(file, "resolved\n");
    await f.git("add", "file.txt");
    const restaged = await f.read();
    expect(restaged.staged).toBe(reviewed.staged);
    expect(restaged.revision).not.toBe(reviewed.revision);
  });

  it("detects an interactive edit stop without conflicts", async () => {
    const f = await fixture();
    await f.git("checkout", "topic");
    const todo = join(f.directory, ".git", "edit-todo.sh");
    await writeFile(
      todo,
      '#!/bin/sh\nprintf "edit %s topic\\n" "$(git rev-parse HEAD)" > "$1"\n',
      { mode: 0o755 },
    );
    await exec("git", ["-C", f.directory, "rebase", "-i", "HEAD~1"], {
      env: {
        ...process.env,
        GIT_SEQUENCE_EDITOR: `sh '${todo}'`,
        GIT_EDITOR: "true",
      },
    });
    const state = await f.read();
    expect(state).toMatchObject({
      kind: "rebase",
      phase: "edit",
      unresolvedPaths: [],
      progress: { current: 1, total: 1 },
    });
    expect(state.actions.find((a) => a.action === "continue")?.enabled).toBe(
      true,
    );
    expect(state.actions.some((a) => a.action === "skip")).toBe(false);
    await writeFile(join(f.directory, "file.txt"), "amended\n");
    await f.git("add", "file.txt");
    expect(
      (await f.read()).actions.find((a) => a.action === "continue")?.enabled,
    ).toBe(false);
  });

  it.each(["continue", "skip"] as const)(
    "returns the next conflict after rebase %s advances a step",
    async (action) => {
      const f = await fixture();
      await writeFile(join(f.directory, "second.txt"), "main\n");
      await f.git("add", "second.txt");
      await f.git("commit", "-m", "main second file");
      await f.git("switch", "topic");
      await writeFile(join(f.directory, "second.txt"), "topic\n");
      await f.git("add", "second.txt");
      await f.git("commit", "-m", "topic second file");
      await expect(f.git("rebase", "main")).rejects.toBeDefined();
      expect((await f.read()).progress).toEqual({ current: 1, total: 2 });
      if (action === "continue") {
        await writeFile(join(f.directory, "file.txt"), "resolved\n");
        await f.git("add", "file.txt");
      }
      expect(await f.execute(action)).toMatchObject({
        kind: "rebase",
        phase: "conflicts",
        progress: { current: 2, total: 2 },
        unresolvedPaths: ["second.txt"],
      });
      await f.execute("abort");
    },
  );

  it.each(["rebase", "cherry-pick", "revert"] as const)(
    "skips the conflicting %s step",
    async (kind) => {
      const f = await fixture();
      await startConflict(f.git, kind);
      expect((await f.execute("skip")).kind).toBe("idle");
    },
  );

  it.each(["continue", "skip", "abort"] as const)(
    "discovers and recovers git am using %s",
    async (action) => {
      const f = await fixture();
      const patch = join(f.directory, ".git", "mail.patch");
      await writeFile(
        patch,
        (await f.git("format-patch", "-1", "topic", "--stdout")).stdout,
      );
      await expect(f.git("am", "--3way", patch)).rejects.toBeDefined();
      expect(await f.read()).toMatchObject({
        kind: "am",
        progress: { current: 1, total: 1 },
        unresolvedPaths: ["file.txt"],
      });
      if (action === "continue") {
        await writeFile(join(f.directory, "file.txt"), "resolved\n");
        await f.git("add", "file.txt");
      }
      expect((await f.execute(action)).kind).toBe("idle");
    },
  );

  it("rediscovers an operation in a linked worktree while the main worktree stays idle", async () => {
    const f = await fixture();
    const linked = `${f.directory}-linked`;
    await f.git("worktree", "add", linked, "topic");
    await expect(
      exec("git", ["-C", linked, "merge", "main"]),
    ).rejects.toBeDefined();
    const linkedScope = { ...f.scope, worktreePath: await realpath(linked) };
    expect((await f.read()).kind).toBe("idle");
    expect(await f.service.read(linkedScope)).toMatchObject({
      kind: "merge",
      unresolvedPaths: ["file.txt"],
    });
    await exec("git", ["-C", linked, "merge", "--abort"]);
    expect((await f.service.read(linkedScope)).kind).toBe("idle");
  });

  it("reports real Git locks and hook failures", async () => {
    const f = await fixture();
    await startConflict(f.git, "merge");
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    await f.git("add", ".");
    const lock = join(f.directory, ".git", "index.lock");
    await writeFile(lock, "other process");
    expect((await f.read()).lock).toBe("index.lock");
    await expect(f.execute("continue")).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "Busy",
    });
    expect(await readFile(lock, "utf8")).toBe("other process");
    await rm(lock);
    const hook = join(f.directory, ".git", "hooks", "pre-commit");
    await writeFile(
      hook,
      '#!/bin/sh\necho "pre-commit: rejected" >&2\nexit 1\n',
    );
    await chmod(hook, 0o755);
    await expect(f.execute("continue")).rejects.toMatchObject({
      reason: "HookFailed",
    });
    expect((await f.read()).kind).toBe("merge");
  });

  it("reports a continue Git finished before it stopped as done and one it never ran as a Git failure", async () => {
    const f = await fixture();
    await startConflict(f.git, "merge");
    await writeFile(join(f.directory, "file.txt"), "resolved\n");
    await f.git("add", ".");
    f.interruptGit("merge --continue", false);
    await expect(f.execute("continue")).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "GitFailed",
    });
    expect((await f.read()).kind).toBe("merge");

    f.interruptGit("merge --continue", true);
    expect((await f.execute("continue")).kind).toBe("idle");
  });
});

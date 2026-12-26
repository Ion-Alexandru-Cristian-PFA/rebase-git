import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import { RepositoryReflogApi } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryStashesApi } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  type AmendFixture,
  amendFixture,
  changesFixture,
  committed,
  numbered,
  startOperation,
} from "#tests-support/working-changes.ts";

describe("Git operations and discards while Amend is on", () => {
  const revertStaged = async (f: AmendFixture) =>
    startOperation(f, {
      _tag: "Revert",
      commits: [await f.commit()],
      mainline: null,
      commit: false,
    });
  it.each<{
    name: string;
    prepare?: (f: AmendFixture) => Promise<unknown>;
    run: (f: AmendFixture) => Promise<unknown>;
  }>([
    { name: "a revert", run: revertStaged },
    {
      name: "applying a stash",
      prepare: async (f) => {
        await writeFile(f.file, numbered());
        await f.git("stash");
      },
      run: async (f) =>
        f.routes(RepositoryStashesApi).apply({
          ...f.scope,
          oid: await f.commit("refs/stash"),
          restoreIndex: false,
          drop: false,
        }),
    },
    {
      name: "checking out another branch",
      prepare: (f) => f.git("branch", "older", "HEAD~"),
      run: (f) =>
        f.routes(RepositoryRefsApi).checkout({
          ...f.scope,
          target: { _tag: "LocalBranch", name: "older" },
        }),
    },
    {
      name: "a reset",
      run: async (f) =>
        f.routes(RepositoryReflogApi).reset({
          ...f.scope,
          branch: "main",
          target: await f.commit("HEAD~"),
          mode: "mixed",
          expectedHead: await f.commit(),
        }),
    },
    {
      name: "a pull that merges",
      prepare: async (f) => {
        const created = join(f.directory, "created.txt");
        const save = async (content: string, other: string) => {
          await writeFile(f.file, content);
          await writeFile(created, other);
          await f.git("commit", "-am", other);
        };
        await f.git("switch", "-c", "upstream");
        await save(numbered(), "theirs\n");
        await f.git("switch", "main");
        await f.git("branch", "--set-upstream-to=upstream");
        await save(numbered(), "ours\n");
        await save(numbered(committed), "ours again\n");
      },
      run: async (f) =>
        f.routes(RepositoryPullApi).pull({
          ...f.scope,
          branch: "main",
          strategy: { kind: "merge", upstream: await f.commit("upstream") },
        }),
    },
  ])("refuses $name until Amend is left", async ({ prepare, run }) => {
    const f = await amendFixture();
    await prepare?.(f);
    await f.whole("unstage");
    const head = await f.commit();

    await expect(run(f)).rejects.toMatchObject({
      reason: "Incompatible",
      detail: "Commit or turn off Amend first.",
    });

    expect(await f.commit()).toBe(head);
    await f.leaveAmend();
    expect(await f.index()).toBe(numbered(committed));
    await run(f);
  });
  it("does not continue a cherry-pick that was staged elsewhere until Amend is left", async () => {
    const f = await amendFixture();
    const created = join(f.directory, "created.txt");
    await f.git("switch", "-c", "picked");
    await writeFile(created, "theirs\n");
    await f.git("commit", "-am", "Conflict");
    await writeFile(f.file, numbered());
    await f.git("commit", "-am", "Undo");
    await f.git("switch", "main");
    await writeFile(created, "ours\n");
    await f.git("commit", "-a", "--amend", "--no-edit");
    await f.whole("unstage");
    await expect(
      f.git("cherry-pick", "--no-commit", "picked~", "picked"),
    ).rejects.toBeDefined();
    await f.git("checkout", "--ours", "created.txt");
    await f.git("add", "created.txt");
    const operations = f.routes(RepositoryOperationsApi);
    const proceed = async () => {
      const { revision } = await operations.read(f.scope);
      return operations.execute({ ...f.scope, revision, action: "continue" });
    };

    await expect(proceed()).rejects.toMatchObject({
      detail: "Commit or turn off Amend first.",
    });

    await f.leaveAmend();
    await proceed();
    expect(await f.index()).toBe(numbered());
  });
  it("stages the whole revert of the last commit once Amend is left", async () => {
    const f = await amendFixture();
    await f.whole("unstage");
    await f.leaveAmend();

    await revertStaged(f);

    const { staged, amending } = await f.read();
    expect(staged.map((file) => file.path)).toEqual([
      "created.txt",
      "file.txt",
    ]);
    expect(amending).toBe(false);
  });
  it("can still leave Amend after another branch at the same commit was checked out", async () => {
    const f = await amendFixture();
    await f.whole("unstage");
    await f.git("switch", "-c", "other");

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered(committed));
  });
  it("puts the other lines back when a fresh staged edit of the last commit's line was discarded", async () => {
    const f = await amendFixture();
    await f.stage({ ...committed, 19: "THIRD" });
    await f.git("commit", "--amend", "--no-edit");
    await f.stage({ ...committed, 15: "NEWER", 19: "THIRD" });
    await f.lines("unstage", 2);
    await f.lines("discard", [15, 19]);

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ 2: "FIRST", 19: "THIRD" }));
  });
  it("offers Continue at a rebase stop only once Amend is left, and aborting ends Amend", async () => {
    const f = await amendFixture();
    const tip = await f.commit();
    const todo = ".git/edit-todo.sh";
    await writeFile(
      join(f.directory, todo),
      `#!/bin/sh\nprintf "edit ${tip}\\n" > "$1"\n`,
      {
        mode: 0o755,
      },
    );
    await f.git("config", "sequence.editor", `sh ${todo}`);
    await f.git("rebase", "-i", "HEAD~");
    const operations = f.routes(RepositoryOperationsApi);
    await f.whole("unstage");
    await f.git("add", "file.txt");
    const stopped = await operations.read(f.scope);
    expect(stopped.actions.find(({ action }) => action === "continue")).toEqual(
      {
        action: "continue",
        enabled: false,
        reason: "Commit or turn off Amend first.",
      },
    );

    await operations.execute({
      ...f.scope,
      revision: stopped.revision,
      action: "abort",
    });

    expect(await f.commit()).toBe(tip);
    expect((await f.read()).amending).toBe(false);
  });
  it("restores files and pulls a branch that is not checked out while Amend is on", async () => {
    const f = await amendFixture();
    await f.git("branch", "upstream");
    await f.git("branch", "older", "HEAD~");
    await f.git("branch", "--set-upstream-to=upstream", "older");
    await f.whole("unstage", "created.txt");

    await f.routes(RepositoryPullApi).pull({ ...f.scope, branch: "older" });
    await f.routes(CommitInspectionApi).restore({
      ...f.scope,
      oid: await f.commit(),
      source: "parent",
      paths: ["file.txt"],
    });

    expect(await f.commit("older")).toBe(await f.commit("upstream"));
    expect(await readFile(f.file, "utf8")).toBe(numbered());
  });
  it("does not leave an Amend that changed since it was shown", async () => {
    const f = await amendFixture();
    await f.whole("unstage");
    const { revision } = await f.read(true);
    await f.leaveAmend();
    await f.whole("unstage", "created.txt");

    await expect(
      f.service.leaveAmend({ ...f.scope, revision }),
    ).rejects.toMatchObject({ reason: "Stale" });

    expect((await f.read()).amending).toBe(true);
  });
  it("does not take files out of the last commit while a merge is in progress", async () => {
    const f = await amendFixture();
    const created = join(f.directory, "created.txt");
    await f.git("switch", "-c", "theirs");
    await writeFile(created, "theirs\n");
    await f.git("commit", "-am", "Theirs");
    await f.git("switch", "main");
    await writeFile(created, "ours\n");
    await f.git("commit", "-a", "--amend", "--no-edit");
    await expect(f.git("merge", "theirs")).rejects.toBeDefined();
    await writeFile(created, "resolved\n");
    await f.git("add", "created.txt");

    await expect(f.whole("unstage")).rejects.toMatchObject({
      detail: "Cannot unstage while merge is in progress.",
    });

    expect(await f.index()).toBe(numbered(committed));
  });
  it("notices another branch at the same commit", async () => {
    const f = await changesFixture();
    const { revision } = await f.read();
    await f.git("switch", "-c", "other");

    await expect(
      f.service.mutate({
        ...f.scope,
        revision,
        action: "stage",
        section: "unstaged",
        selection: { _tag: "All" },
      }),
    ).rejects.toMatchObject({ reason: "Stale" });
  });
  it.each([
    { name: "nothing else", staged: committed },
    { name: "a fresh edit", staged: { ...committed, 28: "FRESH" } },
    { name: "a newer edit of a committed line", staged: { 2: "NEWER" } },
    { name: "a revert of a committed line", staged: { 2: "FIRST" } },
  ])(
    "undoes a discard made in Amend with $name staged, before and after Amend is left",
    async ({ staged }) => {
      const f = await amendFixture();
      await f.stage(staged);
      const discard = await f.whole("discard");
      await f.leaveAmend();
      expect(await f.index()).toBe(numbered(committed));

      await f.undo(discard);

      expect(await f.index()).toBe(numbered(staged));
      expect(await readFile(f.file, "utf8")).toBe(numbered(staged));

      const again = await f.whole("discard");
      await f.undo(again, true);
      expect(await f.index()).toBe(numbered(staged));
      await f.leaveAmend();
      expect(await f.index()).toBe(numbered(staged));
    },
  );
  it("keeps a revert staged after Amend was left when the discard is undone", async () => {
    const f = await amendFixture();
    const discard = await f.whole("discard");
    await f.leaveAmend();
    await f.git("add", "file.txt");

    await f.undo(discard);

    expect(await f.index()).toBe(numbered());
    expect(await readFile(f.file, "utf8")).toBe(numbered(committed));
  });
  it("undoes a discard of a new file after Amend is left", async () => {
    const f = await amendFixture();
    const created = join(f.directory, "created.txt");
    await writeFile(created, "edited\n");
    await f.git("add", ".");
    const discard = await f.whole("discard", "created.txt");
    await f.leaveAmend();

    await f.undo(discard);

    expect((await f.git("show", ":created.txt")).stdout).toBe("edited\n");
    expect(await readFile(created, "utf8")).toBe("edited\n");
  });
  it("undoes a staged discard next to edits staged later, and refuses over them", async () => {
    const f = await amendFixture();
    const undoAfter = async (line: number) => {
      await f.stage({ ...committed, 9: "DISCARDED" });
      const discard = await f.mutate("discard", "staged");
      await f.stage({ ...committed, [line]: "LATER" });
      await writeFile(f.file, numbered(committed));
      return f.undo(discard);
    };

    await undoAfter(20);
    expect(await f.index()).toBe(
      numbered({ ...committed, 9: "DISCARDED", 20: "LATER" }),
    );
    await f.git("reset", "--hard");
    await expect(undoAfter(9)).rejects.toMatchObject({ reason: "Conflict" });
    expect(await f.index()).toBe(numbered({ ...committed, 9: "LATER" }));
  });
});

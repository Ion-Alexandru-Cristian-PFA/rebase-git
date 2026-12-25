import { readFile, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import {
  type PullBranch,
  PullStrategyApi,
  RepositoryPullApi,
} from "#contracts/repository-pull/repository-pull.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { cloneRepository, fastImport, git } from "#tests-support/git.ts";
import { interruptGit, openTestEnvironment } from "#tests-support/server.ts";

describe("fast-forward pull", () => {
  it("fast-forwards the checked-out branch and keeps unrelated local edits", async () => {
    const f = await fixture();
    const incoming = await f.publish("main", "other.txt", "remote");
    await git(f.repositoryPath, "fetch");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");

    await expect(f.pull("main")).resolves.toEqual({
      outcome: "FastForwarded",
      stashKept: false,
    });

    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(incoming);
    expect(await readFile(join(f.repositoryPath, "file.txt"), "utf8")).toBe(
      "local edit\n",
    );
    expect(await readFile(join(f.repositoryPath, "other.txt"), "utf8")).toBe(
      "remote",
    );
  });

  it("reports an up-to-date branch, including one that is only ahead", async () => {
    const f = await fixture();
    const upToDate = { outcome: "UpToDate", stashKept: false };
    await expect(f.pull("main")).resolves.toEqual(upToDate);

    await git(f.repositoryPath, "commit", "--allow-empty", "-m", "local");
    await expect(f.pull("main")).resolves.toEqual(upToDate);
  });

  it("keeps overlapping local edits in the stash list when Git cannot put them back", async () => {
    const f = await fixture();
    const incoming = await f.publish("main", "file.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");

    await expect(f.pull("main")).resolves.toEqual({
      outcome: "FastForwarded",
      stashKept: true,
    });

    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(incoming);
    expect(await git(f.repositoryPath, "stash", "list")).not.toBe("");
  });

  it("points at the stash Git kept the local edits in when another process held the index", async () => {
    const f = await fixture(keepAutostash("autostash", false));
    await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    const local = await git(f.repositoryPath, "rev-parse", "HEAD");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");

    const failure = await f.pull("main").catch((error: unknown) => error);

    expect(failure).toEqual({
      _tag: "PullStashKept",
      stash: {
        oid: await git(f.repositoryPath, "rev-parse", "refs/stash"),
        worktreePath: f.repositoryPath,
      },
      busy: true,
    });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(local);
  });

  it("identifies the linked worktree whose edits Git left in Stashes after pulling", async () => {
    const f = await fixture(keepAutostash("autostash", true));
    const linked = join(f.repositoryPath, "..", "linked");
    await git(f.repositoryPath, "switch", "-c", "other");
    await git(f.repositoryPath, "worktree", "add", linked, "main");
    const incoming = await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await writeFile(join(linked, "file.txt"), "local edit\n");

    const pulled = await f.pull("main");

    expect(pulled).toEqual({
      outcome: "FastForwarded",
      stashKept: false,
      movedToStash: {
        oid: await git(linked, "rev-parse", "refs/stash"),
        worktreePath: linked,
      },
    });
    expect(await git(linked, "rev-parse", "HEAD")).toBe(incoming);
  });

  it("does not point at a stash someone else pushed after Git kept the local edits", async () => {
    const f = await fixture(keepAutostash("someone else", false));
    await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");

    await expect(f.pull("main")).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "Busy",
    });
  });

  it.each([
    { kind: "untracked", excluded: "" },
    { kind: "ignored", excluded: "other.txt\n" },
  ])(
    "refuses an $kind file that the update would overwrite",
    async ({ excluded }) => {
      const f = await fixture();
      await writeFile(
        join(f.repositoryPath, ".git", "info", "exclude"),
        excluded,
      );
      await f.publish("main", "other.txt", "remote\n");
      await git(f.repositoryPath, "fetch");
      const local = await git(f.repositoryPath, "rev-parse", "HEAD");
      await writeFile(join(f.repositoryPath, "other.txt"), "untracked\n");

      await expect(f.pull("main")).rejects.toMatchObject({
        _tag: "PullWouldOverwrite",
        paths: ["other.txt"],
      });
      expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(local);
      expect(await readFile(join(f.repositoryPath, "other.txt"), "utf8")).toBe(
        "untracked\n",
      );
    },
  );

  it("reports a fast-forward Git applied before it stopped as pulled and one it never ran as a Git failure", async () => {
    const applied = await fixture(interruptGit("merge --ff-only", true));
    const incoming = await applied.publish("main", "other.txt", "remote");
    await git(applied.repositoryPath, "fetch");
    await expect(applied.pull("main")).resolves.toEqual({
      outcome: "FastForwarded",
      stashKept: false,
    });
    expect(await git(applied.repositoryPath, "rev-parse", "HEAD")).toBe(
      incoming,
    );

    const untouched = await fixture(interruptGit("merge --ff-only", false));
    await untouched.publish("main", "other.txt", "remote");
    await git(untouched.repositoryPath, "fetch");
    const local = await git(untouched.repositoryPath, "rev-parse", "HEAD");
    await expect(untouched.pull("main")).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "GitFailed",
    });
    expect(await git(untouched.repositoryPath, "rev-parse", "HEAD")).toBe(
      local,
    );
  });

  it("moves the local edits to Stashes when Git is stopped in a hook after the pull landed", async () => {
    const hook = await blockGitInHook();
    const f = await fixture(hook.stopMerge);
    const incoming = await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");
    await hook.install(f.repositoryPath, "post-merge");

    const pulled = await f.pull("main");

    expect(pulled).toEqual({
      outcome: "FastForwarded",
      stashKept: false,
      movedToStash: {
        oid: await git(f.repositoryPath, "rev-parse", "refs/stash"),
        worktreePath: f.repositoryPath,
      },
    });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(incoming);
    expect(await git(f.repositoryPath, "show", "refs/stash:file.txt")).toBe(
      "local edit",
    );
  });

  it("points at the stashed local edits when Git is stopped before the branch moved", async () => {
    const hook = await blockGitInHook();
    const f = await fixture(hook.stopMerge);
    await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    const local = await git(f.repositoryPath, "rev-parse", "HEAD");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");
    await hook.install(
      f.repositoryPath,
      "reference-transaction",
      '[ "$1" = prepared ] && grep -q refs/heads/main || exit 0',
    );

    const failure = await f.pull("main").catch((error: unknown) => error);

    expect(failure).toEqual({
      _tag: "PullStashKept",
      stash: {
        oid: await git(f.repositoryPath, "rev-parse", "refs/stash"),
        worktreePath: f.repositoryPath,
      },
      busy: false,
    });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(local);
    expect(await git(f.repositoryPath, "show", "refs/stash:file.txt")).toBe(
      "local edit",
    );
  });

  it("stops at the fetched commit when the remote moves again", async () => {
    const f = await fixture();
    const fetched = await f.publish("main", "other.txt", "first\n");
    await git(f.repositoryPath, "fetch");
    await f.publish("main", "other.txt", "second\n");

    await f.pull("main");

    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(fetched);
  });

  it("fast-forwards a branch that is not checked out", async () => {
    const f = await fixture();
    await git(f.repositoryPath, "branch", "feature");
    await git(f.repositoryPath, "push", "-u", "origin", "feature");
    const incoming = await f.publish("feature", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");

    await expect(f.pull("feature")).resolves.toEqual({
      outcome: "FastForwarded",
      stashKept: false,
    });

    expect(await git(f.repositoryPath, "rev-parse", "feature")).toBe(incoming);
    expect(await git(f.repositoryPath, "branch", "--show-current")).toBe(
      "main",
    );
    expect(await git(f.repositoryPath, "status", "--porcelain")).toBe("");
  });

  it.each([
    { locks: ["refs/heads/main.lock"], stashed: true },
    { locks: ["refs/heads/main.lock", "refs/stash.lock"], stashed: false },
  ])("says where the local edits are when $locks stop the pull", async (c) => {
    const f = await fixture((runner) => ({
      ...runner,
      run: async (command) => {
        if (command.arguments.includes("--autostash"))
          for (const lock of c.locks)
            await writeFile(join(command.directory, ".git", lock), "");
        return runner.run(command);
      },
    }));
    await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");

    const failure = await f.pull("main").catch((error: unknown) => error);

    expect(failure).toMatchObject(
      c.stashed
        ? { _tag: "PullStashKept", busy: true }
        : {
            _tag: "RepositoryRejected",
            detail: expect.stringMatching(/git stash apply [0-9a-f]{40}/),
          },
    );
    const [oid = ""] = /[0-9a-f]{40}/.exec(JSON.stringify(failure)) ?? [];
    expect(await git(f.repositoryPath, "show", `${oid}:file.txt`)).toBe(
      "local edit",
    );
    expect(await git(f.repositoryPath, "stash", "list", "--format=%H")).toBe(
      c.stashed ? oid : "",
    );
  });

  it("says how to get the local edits back when a hook changed the same file and they can't be stashed", async () => {
    const f = await fixture();
    await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");
    await writeFile(
      join(f.repositoryPath, ".git", "hooks", "post-merge"),
      "#!/bin/sh\necho hook > file.txt\n: > .git/refs/stash.lock\n",
      { mode: 0o755 },
    );

    const failure = await f.pull("main").catch((error: unknown) => error);

    const [, oid = ""] =
      /git stash apply ([0-9a-f]{40})/.exec(JSON.stringify(failure)) ?? [];
    expect(await git(f.repositoryPath, "show", `${oid}:file.txt`)).toBe(
      "local edit",
    );
  });

  it("pulls and merges whatever merge options the branch is set to use", async () => {
    const f = await fixture();
    await git(
      f.repositoryPath,
      "config",
      "branch.main.mergeOptions",
      "--squash --no-commit",
    );
    const incoming = await f.publish("main", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await f.pull("main");
    const fastForwarded = await git(f.repositoryPath, "rev-parse", "HEAD");
    const upstream = await f.publish("main", "other.txt", "again\n");
    await git(f.repositoryPath, "fetch");
    await git(f.repositoryPath, "commit", "--allow-empty", "-m", "local");

    await f.pull("main", { kind: "merge", upstream });

    expect(fastForwarded).toBe(incoming);
    expect(await git(f.repositoryPath, "rev-parse", "HEAD^2")).toBe(upstream);
  });

  it("does not move a branch another worktree is rebasing", async () => {
    const f = await fixture();
    const linked = join(f.repositoryPath, "..", "linked");
    await git(f.repositoryPath, "worktree", "add", linked, "-b", "feature");
    await git(linked, "push", "-u", "origin", "feature");
    await git(linked, "commit", "--allow-empty", "-m", "local");
    await git(linked, "push");
    await git(linked, "reset", "--hard", "HEAD~1");
    await expect(
      git(linked, "rebase", "--force-rebase", "--root", "--exec", "false"),
    ).rejects.toThrow();
    const local = await git(f.repositoryPath, "rev-parse", "feature");

    await expect(f.pull("feature")).rejects.toEqual({
      _tag: "PullBlocked",
      detail: "Finish the operation in the linked worktree first.",
    });

    expect(await git(f.repositoryPath, "rev-parse", "feature")).toBe(local);
  });

  it("fast-forwards the worktree that holds the branch", async () => {
    const f = await fixture();
    const linked = join(f.repositoryPath, "..", "linked");
    await git(f.repositoryPath, "branch", "feature");
    await git(f.repositoryPath, "push", "-u", "origin", "feature");
    await git(f.repositoryPath, "worktree", "add", linked, "feature");
    const incoming = await f.publish("feature", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");

    await expect(f.pull("feature")).resolves.toEqual({
      outcome: "FastForwarded",
      stashKept: false,
    });

    expect(await git(linked, "rev-parse", "HEAD")).toBe(incoming);
    expect(await readFile(join(linked, "other.txt"), "utf8")).toBe("remote\n");
    expect(await git(f.repositoryPath, "branch", "--show-current")).toBe(
      "main",
    );
  });

  it("fast-forwards a clean linked worktree while the active worktree is merging", async () => {
    const f = await fixture();
    const linked = join(f.repositoryPath, "..", "linked");
    await git(f.repositoryPath, "branch", "feature");
    await git(f.repositoryPath, "push", "-u", "origin", "feature");
    await commitFile(f.repositoryPath, {
      branch: "topic",
      parent: "main",
      file: "file.txt",
      content: "topic\n",
    });
    await writeFile(join(f.repositoryPath, "file.txt"), "main\n");
    await git(f.repositoryPath, "commit", "-am", "main");
    await git(f.repositoryPath, "worktree", "add", linked, "feature");
    const incoming = await f.publish("feature", "other.txt", "remote\n");
    await git(f.repositoryPath, "fetch");
    await expect(git(f.repositoryPath, "merge", "topic")).rejects.toThrow();

    await expect(f.pull("feature")).resolves.toEqual({
      outcome: "FastForwarded",
      stashKept: false,
    });

    expect(await git(linked, "rev-parse", "HEAD")).toBe(incoming);
  });

  it("explains missing and deleted upstreams", async () => {
    const f = await fixture();
    await git(f.repositoryPath, "branch", "untracked");
    await expect(f.pull("untracked")).rejects.toMatchObject({
      _tag: "UpstreamMissing",
    });

    await git(f.repositoryPath, "switch", "-c", "feature");
    await git(f.repositoryPath, "push", "-u", "origin", "feature");
    await git(f.repositoryPath, "push", "origin", "--delete", "feature");
    await git(f.repositoryPath, "fetch", "--prune");
    await expect(f.pull("feature")).rejects.toMatchObject({
      _tag: "UpstreamMissing",
      upstream: "origin/feature",
    });
  });

  it("refuses to pull while a merge is in progress", async () => {
    const f = await fixture();
    await git(f.repositoryPath, "switch", "-c", "topic");
    await writeFile(join(f.repositoryPath, "file.txt"), "topic\n");
    await git(f.repositoryPath, "commit", "-am", "topic");
    await git(f.repositoryPath, "switch", "main");
    await writeFile(join(f.repositoryPath, "file.txt"), "main\n");
    await git(f.repositoryPath, "commit", "-am", "main");
    await expect(git(f.repositoryPath, "merge", "topic")).rejects.toThrow();

    await expect(f.pull("main")).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "Incompatible",
      detail: expect.stringMatching(/merge is in progress/),
    });
  });
});

describe("diverged pull", () => {
  it("asks for a choice and names the upstream commit it saw", async () => {
    const f = await divergedFixture();

    await expect(f.pull("main")).rejects.toEqual({
      _tag: "PullDiverged",
      upstream: "origin/main",
      upstreamCommit: f.incoming,
    });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(f.local);
  });

  it("rebases the local commits onto the upstream and puts local edits back", async () => {
    const f = await divergedFixture();
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");

    await expect(
      f.pull("main", { kind: "rebase", upstream: f.incoming }),
    ).resolves.toEqual({
      outcome: "Rebased",
      stashKept: false,
      moved: movedMain,
    });

    expect(await git(f.repositoryPath, "rev-parse", "HEAD~1")).toBe(f.incoming);
    expect(await readFile(join(f.repositoryPath, "file.txt"), "utf8")).toBe(
      "local edit\n",
    );
    expect(await git(f.repositoryPath, "stash", "list")).toBe("");
  });

  it("rebases an earlier local merge into a straight line", async () => {
    const f = await divergedFixture();
    await commitFile(f.repositoryPath, {
      branch: "topic",
      parent: "main",
      file: "topic.txt",
      content: "topic\n",
    });
    await git(f.repositoryPath, "merge", "--no-ff", "-m", "merge", "topic");

    await expect(
      f.pull("main", { kind: "rebase", upstream: f.incoming }),
    ).resolves.toEqual({
      outcome: "Rebased",
      stashKept: false,
      moved: movedMain,
    });

    expect(await git(f.repositoryPath, "rev-list", "--merges", "HEAD")).toBe(
      "",
    );
    expect(
      await git(f.repositoryPath, "rev-list", "--count", `${f.incoming}..HEAD`),
    ).toBe("2");
  });

  it("merges the upstream with the setting saved for the repository", async () => {
    const f = await divergedFixture();
    await f.save("merge");

    await expect(f.pull("main")).resolves.toEqual({
      outcome: "Merged",
      stashKept: false,
      moved: { ...movedMain, from: f.local },
    });

    expect(await git(f.repositoryPath, "rev-parse", "HEAD^1", "HEAD^2")).toBe(
      `${f.local}\n${f.incoming}`,
    );
    expect(await git(f.repositoryPath, "log", "-1", "--format=%s")).toMatch(
      /^Merge remote-tracking branch 'origin\/main'/,
    );
  });

  it("merges the upstream when a local branch has the same short name", async () => {
    const f = await divergedFixture();
    await git(f.repositoryPath, "branch", "origin/main");
    await f.save("merge");

    await f.pull("main");

    expect(await git(f.repositoryPath, "rev-parse", "HEAD^2")).toBe(f.incoming);
  });

  it("applies a choice made for no particular commit to what was fetched", async () => {
    const f = await divergedFixture();
    await f.save("merge");

    await expect(f.pull("main", { kind: "rebase" })).resolves.toMatchObject({
      outcome: "Rebased",
    });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD~1")).toBe(f.incoming);
  });

  it("refuses a choice made for an upstream commit that has since moved", async () => {
    const f = await divergedFixture();
    await f.publish("main", "other.txt", "again\n");
    await git(f.repositoryPath, "fetch");

    await expect(
      f.pull("main", { kind: "merge", upstream: f.incoming }),
    ).rejects.toEqual({ _tag: "UpstreamMoved" });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(f.local);
  });

  it("leaves the branch alone when it no longer tracks what the pull was asked for", async () => {
    const f = await divergedFixture();
    await f.save("merge");

    await expect(f.pull("main", undefined, "origin/other")).rejects.toEqual({
      _tag: "UpstreamMoved",
    });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(f.local);
  });

  it.each(["rebase", "merge"] as const)(
    "refuses an untracked file that the %s would overwrite",
    async (kind) => {
      const f = await divergedFixture();
      await writeFile(join(f.repositoryPath, "other.txt"), "untracked\n");

      await expect(
        f.pull("main", { kind, upstream: f.incoming }),
      ).rejects.toEqual({ _tag: "PullWouldOverwrite", paths: ["other.txt"] });
      expect(await git(f.repositoryPath, "rev-parse", "HEAD")).toBe(f.local);
      expect(await readFile(join(f.repositoryPath, "other.txt"), "utf8")).toBe(
        "untracked\n",
      );
    },
  );

  it("merges and keeps overlapping local edits in the stash list when Git cannot put them back", async () => {
    const f = await divergedFixture({ incoming: "file.txt" });
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");

    await expect(
      f.pull("main", { kind: "merge", upstream: f.incoming }),
    ).resolves.toEqual({
      outcome: "Merged",
      stashKept: true,
      moved: movedMain,
    });

    expect(await git(f.repositoryPath, "rev-parse", "HEAD^2")).toBe(f.incoming);
    expect(await git(f.repositoryPath, "stash", "list")).not.toBe("");
  });

  it("finishes the merge and moves the local edits to Stashes when Git is stopped in a hook after it landed", async () => {
    const hook = await blockGitInHook();
    const f = await divergedFixture({ wrap: hook.stopMerge });
    await writeFile(join(f.repositoryPath, "file.txt"), "local edit\n");
    await hook.install(f.repositoryPath, "post-merge");

    const pulled = await f.pull("main", {
      kind: "merge",
      upstream: f.incoming,
    });

    expect(pulled).toEqual({
      outcome: "Merged",
      stashKept: false,
      movedToStash: {
        oid: await git(f.repositoryPath, "rev-parse", "refs/stash"),
        worktreePath: f.repositoryPath,
      },
      moved: movedMain,
    });
    expect(await git(f.repositoryPath, "rev-parse", "HEAD^2")).toBe(f.incoming);
    await expect(
      git(f.repositoryPath, "rev-parse", "--verify", "MERGE_HEAD"),
    ).rejects.toThrow();
  });

  it("refuses to merge an upstream with unrelated history without naming the remote", async () => {
    const f = await fixture();
    await git(f.repositoryPath, "switch", "--orphan", "unrelated");
    await git(f.repositoryPath, "commit", "--allow-empty", "-m", "unrelated");
    await git(f.repositoryPath, "branch", "--set-upstream-to=origin/main");
    const upstream = await git(f.repositoryPath, "rev-parse", "origin/main");

    await expect(
      f.pull("unrelated", { kind: "merge", upstream }),
    ).rejects.toEqual({
      _tag: "PullBlocked",
      detail: "The remote branch has no history in common.",
    });
  });

  it("stops on a conflicting rebase and hands over the operation", async () => {
    const f = await divergedFixture({ local: "other.txt" });

    await expect(
      f.pull("main", { kind: "rebase", upstream: f.incoming }),
    ).resolves.toMatchObject({
      outcome: "Stopped",
      worktreePath: f.repositoryPath,
      operation: {
        kind: "rebase",
        phase: "conflicts",
        unresolvedPaths: ["other.txt"],
      },
    });
  });
});

async function blockGitInHook() {
  const started = Promise.withResolvers<void>();
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => undefined);
    started.resolve();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return {
    install: (repositoryPath: string, name: string, guard = "") =>
      writeFile(
        join(repositoryPath, ".git", "hooks", name),
        `#!/bin/sh\n${guard}\nexec node -e 'require("net").connect(${port}, "127.0.0.1").resume()'\n`,
        { mode: 0o755 },
      ),
    stopMerge: (runner: GitCommandRunner): GitCommandRunner => ({
      ...runner,
      run: (command) =>
        runner.run(
          command.arguments.includes("--autostash")
            ? {
                ...command,
                onSpawn: (_pid, stop) => void started.promise.then(stop),
              }
            : command,
        ),
    }),
  };
}

function keepAutostash(message: string, landed: boolean) {
  return (runner: GitCommandRunner): GitCommandRunner => ({
    ...runner,
    run: (command) =>
      command.arguments[0] !== "merge"
        ? runner.run(command)
        : (async () => {
            const git = (...args: string[]) =>
              runner.run({ ...command, arguments: args });
            const stash = (await git("stash", "create")).stdout.trim();
            await git("stash", "store", "-m", message, stash);
            await git("reset", "--hard", "--quiet");
            if (landed)
              return {
                ...(await runner.run(command)),
                stderr:
                  "error: could not apply autostash; your changes are safe in the stash\n",
              };
            return {
              exitCode: 128,
              stdout: "",
              stderr: `fatal: Unable to create '${command.directory}/.git/index.lock': File exists.\n\nAnother git process seems to be running in this repository.\nApplying autostash resulted in conflicts.\nYour changes are safe in the stash.\nYou can run "git stash pop" or "git stash drop" at any time.\n`,
            };
          })(),
  });
}

const movedMain = {
  branch: "main",
  from: expect.any(String),
  to: expect.any(String),
};

async function divergedFixture({
  incoming: incomingFile = "other.txt",
  local: localFile = "local.txt",
  wrap = undefined as
    | ((runner: GitCommandRunner) => GitCommandRunner)
    | undefined,
} = {}) {
  const f = await fixture(wrap);
  const incoming = await f.publish("main", incomingFile, "remote\n");
  await git(f.repositoryPath, "fetch");
  await writeFile(join(f.repositoryPath, localFile), "local\n");
  await git(f.repositoryPath, "add", localFile);
  await git(f.repositoryPath, "commit", "-m", "local");
  const local = await git(f.repositoryPath, "rev-parse", "HEAD");
  return { ...f, incoming, local };
}

async function fixture(wrap?: (runner: GitCommandRunner) => GitCommandRunner) {
  const environment = await openTestEnvironment({ git: wrap });
  const root = environment.home;
  const originPath = join(root, "origin.git");
  const repositoryPath = join(root, "repository");
  await git(root, "init", "--bare", "-b", "main", originPath);
  await commitFile(originPath, {
    branch: "main",
    file: "file.txt",
    content: "base\n",
  });
  await cloneRepository(
    originPath,
    repositoryPath,
    "--config",
    "user.name=Rebase test",
    "--config",
    "user.email=rebase@example.test",
  );

  const repositoryId = (await environment.remember(repositoryPath)).id;
  const service = environment.routes(RepositoryPullApi);
  const strategies = environment.routes(PullStrategyApi);
  return {
    repositoryPath,
    pull: (
      branch: string,
      strategy?: PullBranch["strategy"],
      upstream?: string,
    ) =>
      service.pull({
        repositoryId,
        worktreePath: repositoryPath,
        branch,
        ...(strategy === undefined ? {} : { strategy }),
        ...(upstream === undefined ? {} : { upstream }),
      }),
    save: (value: "merge" | "rebase") =>
      strategies.saveRepository({ repositoryId, value }),
    publish: (branch: string, file: string, content: string) =>
      commitFile(originPath, { branch, parent: branch, file, content }),
  };
}

async function commitFile(
  path: string,
  commit: {
    readonly branch: string;
    readonly parent?: string;
    readonly file: string;
    readonly content: string;
  },
) {
  const parent =
    commit.parent === undefined ? "" : `from refs/heads/${commit.parent}^0\n`;
  await fastImport(
    path,
    `commit refs/heads/${commit.branch}\ncommitter Rebase test <rebase@example.test> 0 +0000\ndata <<END\nupdate ${commit.file}\nEND\n${parent}M 100644 inline ${commit.file}\ndata ${Buffer.byteLength(commit.content)}\n${commit.content}\n`,
  );
  return git(path, "rev-parse", `refs/heads/${commit.branch}`);
}

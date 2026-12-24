import { access, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { CommandReport } from "#contracts/command-progress/command-progress.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryReflogApi } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import { RepositoryStashesApi } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  RepositoryWorktreesApi,
  WorktreeChanged,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

describe("Writes whose request is cancelled once Git started", () => {
  it("finishes a hard reset", async () => {
    const f = await fixture("reset --hard");
    const target = await git(f.directory, "rev-parse", "HEAD~1");
    await git(f.directory, "branch", "kept");

    await f.routes(RepositoryReflogApi).reset({
      ...f.scope,
      branch: "main",
      target,
      mode: "hard",
      expectedHead: await git(f.directory, "rev-parse", "HEAD"),
    });

    expect(await git(f.directory, "rev-parse", "HEAD")).toBe(target);
    expect(await f.status()).toBe("");
  });

  it.each([
    { hook: "pre-commit", lands: false },
    { hook: "post-commit", lands: true },
  ])(
    "leaves the branch and the staged files consistent when cancelled in the $hook hook",
    async ({ hook, lands }) => {
      const f = await fixture("never");
      const before = await git(f.directory, "rev-parse", "HEAD");
      await f.edit("staged\n");
      await git(f.directory, "add", "file.txt");
      await writeFile(
        join(f.directory, ".git", "hooks", hook),
        "#!/bin/sh\necho checking >&2\ntouch .git/hook-started\nwhile :; do sleep 1; done\n",
        { mode: 0o755 },
      );
      const changes = f.routes(RepositoryChangesApi);
      const { revision } = await changes.read({ ...f.scope, amend: false });

      const committing = changes
        .commit({ ...f.scope, amend: false, revision, message: "Cancelled" })
        .catch(() => undefined);
      await expect
        .poll(() =>
          access(join(f.directory, ".git", "hook-started")).then(
            () => true,
            () => false,
          ),
        )
        .toBe(true);
      expect(f.output.at(-1)).toEqual({ line: "checking" });
      f.cancel();
      await committing;

      const head = await git(f.directory, "rev-parse", "HEAD");
      expect(head !== before).toBe(lands);
      expect(await f.status()).toBe(lands ? "" : "M  file.txt");
      await rm(join(f.directory, ".git", "hooks", hook));
      await git(f.directory, "commit", "--allow-empty", "-m", "Next");
    },
  );

  it("applies a popped stash and drops it", async () => {
    const f = await fixture("stash apply");
    await f.edit("stashed\n");
    await git(f.directory, "stash", "push");

    await f.routes(RepositoryStashesApi).apply({
      ...f.scope,
      oid: await git(f.directory, "rev-parse", "stash"),
      restoreIndex: false,
      drop: true,
    });

    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "stashed\n",
    );
    expect(await git(f.directory, "stash", "list")).toBe("");
  });

  it("moves changes into an existing stash without leaving the old one", async () => {
    const f = await fixture("stash store");
    await writeFile(join(f.directory, "notes.md"), "notes\n");
    await git(f.directory, "stash", "push", "--include-untracked");
    await f.edit("stashed\n");
    const { revision } = await f
      .routes(RepositoryChangesApi)
      .read({ ...f.scope, amend: false });

    const { oid } = await f.routes(RepositoryStashesApi).save({
      ...f.scope,
      revision,
      into: await git(f.directory, "rev-parse", "stash"),
      section: "unstaged",
      paths: ["file.txt"],
    });

    expect(await git(f.directory, "stash", "list", "--format=%H")).toBe(oid);
    expect(await f.status()).toBe("");
  });

  it("deletes the settings of a deleted branch", async () => {
    const f = await fixture("update-ref --stdin");
    const target = await git(f.directory, "rev-parse", "HEAD");
    await git(f.directory, "branch", "topic");
    await git(f.directory, "config", "branch.topic.rebaseSettled", "false");

    await f.routes(RepositoryBranchesApi).delete({
      ...f.scope,
      branches: [{ local: { name: "topic", target } }],
      force: true,
    });

    await expect(
      git(f.directory, "config", "--get-regexp", "^branch\\.topic\\."),
    ).rejects.toThrow();
  });

  it("removes the whole worktree", async () => {
    const f = await fixture("worktree remove");
    const target = join(f.directory, "..", "linked");
    await git(f.directory, "worktree", "add", target);

    const worktrees = f.routes(RepositoryWorktreesApi);
    const review = WorktreeChanged.parse(
      await worktrees
        .remove({ ...f.scope, target })
        .catch((failure: unknown) => failure),
    );

    await worktrees.remove({
      ...f.scope,
      target,
      confirmation: review.fingerprint,
    });

    await expect(access(target)).rejects.toThrow();
  });
});

async function fixture(cancelledAt: string) {
  const request = new AbortController();
  const environment = await openTestEnvironment({
    git: (runner) => ({
      ...runner,
      run: (command) => {
        if (command.arguments.join(" ").startsWith(cancelledAt))
          request.abort();
        return runner.run(command);
      },
    }),
  });
  const directory = join(environment.home, "repository");
  const edit = (content: string) =>
    writeFile(join(directory, "file.txt"), content);
  await createRepository(directory);
  await git(directory, "config", "user.name", "Test");
  await git(directory, "config", "user.email", "test@example.com");
  await edit("committed\n");
  await git(directory, "add", "file.txt");
  await git(directory, "commit", "-m", "file");
  const repositoryId = (await environment.remember(directory)).id;
  const output: CommandReport[] = [];
  environment.progress.subscribe(
    repositoryId,
    RepositoryChangesApi.commit._tag,
    (report) => output.push(report),
  );
  return {
    directory,
    edit,
    output,
    cancel: () => request.abort(),
    scope: { repositoryId, worktreePath: directory },
    status: () => git(directory, "status", "--porcelain"),
    routes: <Api extends Parameters<typeof environment.routes>[0]>(api: Api) =>
      environment.routes(api, request.signal),
  };
}

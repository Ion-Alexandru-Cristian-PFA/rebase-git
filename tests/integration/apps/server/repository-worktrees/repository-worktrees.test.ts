import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { WorktreeChanged } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { createLocalGitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { readChanges } from "#server/features/repository-changes/git/read-changes.ts";
import { openWorktree } from "#server/features/repository-worktrees/create-worktree.ts";
import {
  readWorktreeStatus,
  removeWorktree,
  unlockWorktree,
} from "#server/features/repository-worktrees/repository-worktrees.ts";
import {
  createWorktreeLocations,
  readWorktrees,
} from "#server/repository/repository-access.ts";
import { createRepositoryCoordination } from "#server/repository/repository-coordination.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

const repositoryId = "00000000-0000-4000-8000-000000000001";
const runner = createLocalGitCommandRunner();
const coordination = createRepositoryCoordination(
  runner,
  createWorktreeLocations(runner),
);
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => removeTemporaryDirectory(path)),
  );
});

describe("repository worktrees", () => {
  it("creates worktrees for new and existing branches and refuses a held branch or a used folder", async () => {
    const { root, main, paths } = await fixture({ branches: ["topic"] });
    const head = await git(main, "rev-parse", "HEAD");
    const scope = { repositoryId, worktreePath: main };
    const fresh = join(root, "main.worktrees", "feature-new");
    const topic = join(root, "main.worktrees", "topic");

    const created = await openWorktree(
      runner,
      { coordination, paths },
      {
        ...scope,
        path: fresh,
        start: { _tag: "NewBranch", name: "feature/new", startPoint: head },
      },
    );
    await openWorktree(
      runner,
      { coordination, paths },
      {
        ...scope,
        path: topic,
        start: { _tag: "Branch", name: "topic" },
      },
    );

    expect(created.worktreePath).toBe(fresh);
    expect(await git(fresh, "branch", "--show-current")).toBe("feature/new");
    expect(await git(topic, "branch", "--show-current")).toBe("topic");
    await expect(
      fail(
        openWorktree(
          runner,
          { coordination, paths },
          {
            ...scope,
            path: join(root, "again"),
            start: { _tag: "Branch", name: "topic" },
          },
        ),
      ),
    ).resolves.toMatchObject({
      _tag: "BranchCheckedOutElsewhere",
      name: "topic",
    });
    await expect(
      fail(
        openWorktree(
          runner,
          { coordination, paths },
          {
            ...scope,
            path: fresh,
            start: { _tag: "NewBranch", name: "other", startPoint: head },
          },
        ),
      ),
    ).resolves.toEqual({ _tag: "WorktreeRejected", reason: "FolderExists" });
    await writeFile(join(root, "file"), "not a folder");
    await expect(
      openWorktree(
        runner,
        { coordination, paths: { worktreesDirectory: join(root, "file") } },
        {
          ...scope,
          start: { _tag: "NewBranch", name: "other", startPoint: head },
        },
      ),
    ).rejects.toMatchObject({ _tag: expect.any(String) });
    expect(await git(main, "branch", "--list", "other")).toBe("");
  });

  it("picks a free folder named after the branch when none is given", async () => {
    const { main, paths } = await fixture({ branches: ["feature/x"] });
    const trees = join(paths.worktreesDirectory, "main");
    await mkdir(join(trees, "feature-x"), { recursive: true });
    await writeFile(join(trees, "feature-x", "notes.md"), "kept");

    const { worktreePath } = await openWorktree(
      runner,
      { coordination, paths },
      {
        repositoryId,
        worktreePath: main,
        start: { _tag: "Branch", name: "feature/x" },
      },
    );

    expect(worktreePath).toBe(join(trees, "feature-x-2"));
    expect(await git(worktreePath, "branch", "--show-current")).toBe(
      "feature/x",
    );
  });

  it("counts a staged rename as one file, an unstaged one as two and every file of a new folder, as Changes does", async () => {
    const { main } = await fixture();
    await writeFile(join(main, "README.md"), "one\ntwo\nthree\n");
    await writeFile(join(main, "plan.md"), "steps\n");
    await writeFile(join(main, "todo.md"), "four\nfive\nsix\n");
    await git(main, "add", ".");
    await git(main, "commit", "-m", "add files");
    await git(main, "config", "status.renames", "copies");
    await writeFile(join(main, "COPY.md"), "one\ntwo\nthree\n");
    await git(main, "add", "COPY.md");
    await git(main, "mv", "README.md", "GUIDE.md");
    await writeFile(join(main, "plan.md"), "more steps\n");
    await rename(join(main, "todo.md"), join(main, "done.md"));
    await git(main, "add", "--intent-to-add", "done.md");
    await mkdir(join(main, "new"));
    await writeFile(join(main, "new", "a.md"), "a\n");
    const untracked = Array.from({ length: 700 }, (_, index) =>
      `${index}`.padStart(100, "b"),
    );
    await Promise.all(
      untracked.map((name) => writeFile(join(main, "new", name), "b\n")),
    );

    const { snapshot } = await readChanges(runner, {
      repositoryId,
      worktreePath: main,
      amend: false,
    });

    expect(await readWorktreeStatus(runner, main)).toEqual({
      worktrees: [
        {
          path: main,
          unstaged: snapshot.unstaged.length,
          staged: snapshot.staged.length,
        },
      ],
    });
    expect([snapshot.unstaged.length, snapshot.staged.length]).toEqual([
      704, 2,
    ]);
  });

  it("counts uncommitted changes and deletes them only after the user saw them, never commits on no branch", async () => {
    const { root, main } = await fixture();
    const topic = join(root, "topic");
    await git(main, "worktree", "add", "-b", "topic", topic);
    await writeFile(join(topic, "notes.md"), "draft\n");
    await writeFile(join(topic, "plan.md"), "steps\n");
    await git(topic, "add", "plan.md");
    await writeFile(join(main, ".git", "info", "exclude"), ".env\nbuild/\n");
    await mkdir(join(topic, "build"));
    await writeFile(join(topic, "build", "app.js"), "built\n");
    await writeFile(join(topic, ".env"), "KEY=1\n");
    const target = { repositoryId, worktreePath: main, target: topic };

    expect(await readWorktreeStatus(runner, main)).toEqual({
      worktrees: [
        { path: main, unstaged: 0, staged: 0 },
        { path: topic, unstaged: 1, staged: 1 },
      ],
    });
    const review = WorktreeChanged.parse(
      await fail(removeWorktree(runner, coordination, target)),
    );
    expect(review.uncommitted.paths).toEqual(["plan.md", "notes.md"]);
    expect(review.ignored).toEqual({
      paths: [".env", "build/"],
      count: 2,
    });
    await expect(
      fail(removeWorktree(runner, coordination, { ...target, target: main })),
    ).resolves.toEqual({ _tag: "WorktreeRejected", reason: "Main" });

    await removeWorktree(runner, coordination, {
      ...target,
      confirmation: review.fingerprint,
    });

    await expect(access(topic)).rejects.toThrow();
    expect(await git(main, "branch", "--list", "topic")).toBe("topic");
    const spike = join(root, "spike");
    await git(main, "worktree", "add", "--detach", spike);
    await git(spike, "commit", "--allow-empty", "-m", "on no branch");
    await expect(
      fail(removeWorktree(runner, coordination, { ...target, target: spike })),
    ).resolves.toEqual({ _tag: "WorktreeRejected", reason: "Unsaved" });
  });

  it("waits for a write inside the worktree and then reviews what it wrote", async () => {
    const { root, main } = await fixture();
    const target = join(root, "topic");
    await git(main, "worktree", "add", "-b", "topic", target);
    const writing = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const write = coordination.run(
      target,
      { name: "stage", locks: ["worktree"], duringOperation: "block" },
      async () => {
        writing.resolve();
        await release.promise;
        await writeFile(join(target, "written.txt"), "written");
      },
    );
    await writing.promise;

    const removal = fail(
      removeWorktree(
        runner,
        {
          run: (...run) => {
            requested.resolve();
            return coordination.run(...run);
          },
        },
        { worktreePath: main, target },
      ),
    );
    await requested.promise;
    release.resolve();
    await write;

    expect(WorktreeChanged.parse(await removal).uncommitted.paths).toEqual([
      "written.txt",
    ]);
  });

  it("requires a fresh decision when a single untracked file moves or its contents change", async () => {
    const { root, main } = await fixture();
    const target = join(root, "topic");
    await git(main, "worktree", "add", "-b", "topic", target);
    const remove = (confirmation?: string) =>
      removeWorktree(runner, coordination, {
        worktreePath: main,
        target,
        confirmation,
      });
    await mkdir(join(target, "drafts"));
    const first = join(target, "drafts", "first.txt");
    const second = join(target, "drafts", "second.txt");
    await writeFile(first, "draft");
    const review = WorktreeChanged.parse(await fail(remove()));
    expect(review.uncommitted.paths).toEqual(["drafts/first.txt"]);

    await rename(first, second);
    const moved = WorktreeChanged.parse(await fail(remove(review.fingerprint)));
    expect(moved.uncommitted.paths).toEqual(["drafts/second.txt"]);

    await writeFile(second, "final");
    const edited = WorktreeChanged.parse(await fail(remove(moved.fingerprint)));
    expect(edited.fingerprint).not.toBe(moved.fingerprint);
    expect(await readFile(second, "utf8")).toBe("final");

    await remove(edited.fingerprint);
    await expect(access(target)).rejects.toThrow();
  });

  it("keeps a locked worktree on an unplugged drive, prunes it once unlocked", async () => {
    const { root, main } = await fixture();
    const usb = join(root, "usb");
    await git(main, "worktree", "add", "-b", "usb", usb);
    await git(main, "worktree", "lock", "--reason", "on the drive", usb);
    const target = { repositoryId, worktreePath: main, target: usb };

    await removeTemporaryDirectory(usb);

    expect(await readWorktreeStatus(runner, main)).toEqual({
      worktrees: [{ path: main, unstaged: 0, staged: 0 }],
    });
    await expect(
      fail(
        removeWorktree(runner, coordination, {
          ...target,
          confirmation: "prune",
        }),
      ),
    ).resolves.toEqual({ _tag: "WorktreeRejected", reason: "Locked" });
    await unlockWorktree(runner, target);
    expect((await readWorktrees(runner, main))[1]).toMatchObject({
      missing: true,
    });
    await removeWorktree(runner, coordination, {
      ...target,
      confirmation: "prune",
    });

    expect(await readWorktrees(runner, main)).toHaveLength(1);
  });
});

async function fixture(options?: { readonly branches?: readonly string[] }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "rebase-wt-")));
  directories.push(root);
  const main = join(root, "main");
  await createRepository(main, options);
  return { root, main, paths: { worktreesDirectory: join(root, "trees") } };
}

function fail(promise: Promise<unknown>) {
  return promise.catch((failure: unknown) => failure);
}

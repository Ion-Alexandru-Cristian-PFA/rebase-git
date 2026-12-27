import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import {
  NewBranchWorktreeApi,
  WorktreeChanged,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { createLocalGitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { openWorktree } from "#server/features/repository-worktrees/create-worktree.ts";
import { removeWorktree } from "#server/features/repository-worktrees/repository-worktrees.ts";
import { createWorktreeLocations } from "#server/repository/repository-access.ts";
import { createRepositoryCoordination } from "#server/repository/repository-coordination.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { openIsolatedTestEnvironment } from "#tests-support/server.ts";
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

describe("opening a branch in a worktree", () => {
  it("moves the branch that is open in main with its staged, unstaged, untracked and ignored files", async () => {
    const { main, open } = await onTopic();
    await writeFile(join(main, "staged.md"), "staged\n");
    await git(main, "add", "staged.md");
    await writeFile(join(main, "README.md"), "edited\n");
    await writeFile(join(main, "notes.md"), "untracked\n");
    await writeFile(join(main, ".env"), "KEY=1\n");

    const { worktreePath, ...moved } = await open();

    expect(moved).toEqual({ mainBranch: "main" });
    expect(await git(main, "branch", "--show-current")).toBe("main");
    expect(await git(main, "status", "--porcelain")).toBe("");
    expect(await git(worktreePath, "branch", "--show-current")).toBe("topic");
    expect(
      (await git(worktreePath, "status", "--porcelain")).split("\n"),
    ).toEqual(["M README.md", "A  staged.md", "?? notes.md"]);
    expect(await readFile(join(worktreePath, ".env"), "utf8")).toBe("KEY=1\n");
    expect(await readFile(join(main, ".env"), "utf8")).toBe("KEY=1\n");
    expect(await git(main, "stash", "list")).toBe("");
  });

  it("puts everything back when main cannot go to the default branch", async () => {
    const { main, open } = await onTopic();
    await git(main, "switch", "main");
    await writeFile(join(main, ".env"), "tracked on main\n");
    await git(main, "add", "--force", ".env");
    await git(main, "commit", "-m", "track the settings");
    await git(main, "switch", "topic");
    await writeFile(join(main, ".env"), "KEY=1\n");
    await writeFile(join(main, "README.md"), "edited\n");

    await expect(open()).rejects.toMatchObject({ _tag: "CheckoutRejected" });

    expect(await git(main, "branch", "--show-current")).toBe("topic");
    expect(await git(main, "status", "--porcelain")).toBe("M README.md");
    expect(await readFile(join(main, ".env"), "utf8")).toBe("KEY=1\n");
    expect(await git(main, "stash", "list")).toBe("");
    expect(
      (await git(main, "worktree", "list", "--porcelain")).match(
        /^worktree /gm,
      ),
    ).toHaveLength(1);
  });

  it("moves the branch even when the repository's checkout hook fails", async () => {
    const { main, open } = await onTopic();
    await writeFile(
      join(main, ".git", "hooks", "post-checkout"),
      "#!/bin/sh\nexit 1\n",
      { mode: 0o755 },
    );
    await writeFile(join(main, "README.md"), "edited\n");

    const { worktreePath, mainBranch } = await open();

    expect(mainBranch).toBe("main");
    expect(await git(main, "status", "--porcelain")).toBe("");
    expect(await git(worktreePath, "branch", "--show-current")).toBe("topic");
    expect(await git(worktreePath, "status", "--porcelain")).toBe(
      "M README.md",
    );
  });

  it("refuses to move a branch when main has nowhere to go", async () => {
    const { root, main, open } = await onTopic();
    const other = join(root, "other");
    await git(main, "worktree", "add", other, "main");

    await expect(open()).rejects.toEqual({
      _tag: "BranchCheckedOutElsewhere",
      name: "main",
      worktreePath: other,
    });
    await expect(open(other, "main")).rejects.toMatchObject({
      _tag: "BranchCheckedOutElsewhere",
    });
    await git(main, "worktree", "remove", other);
    await git(main, "branch", "-m", "main", "trunk");
    await expect(open()).rejects.toEqual({
      _tag: "WorktreeRejected",
      reason: "NoDefaultBranch",
    });
    expect(await git(main, "branch", "--show-current")).toBe("topic");
  });

  it("copies ignored files except nested repositories, asks only about the ones that changed and removes nothing behind a link", async () => {
    const { root, main, paths } = await onTopic();
    await git(main, "branch", "other");
    await mkdir(join(main, "build", "deep"), { recursive: true });
    await writeFile(join(main, "build", "deep", "app.js"), "built\n");
    await writeFile(join(main, ".env"), "KEY=1\n");
    await createRepository(join(main, "build", "nested"));
    await mkdir(join(root, "outside"));
    await writeFile(join(root, "outside", "kept.md"), "kept");
    await symlink(
      join(root, "outside"),
      join(main, "build", "linked"),
      "junction",
    );
    const create = () =>
      openWorktree(
        runner,
        { coordination, paths },
        {
          repositoryId,
          worktreePath: main,
          start: { _tag: "Branch", name: "other" },
        },
      );

    const { worktreePath, ...created } = await create();

    expect(created).toEqual({});
    expect(await git(main, "branch", "--show-current")).toBe("topic");
    expect(
      await readFile(join(worktreePath, "build", "deep", "app.js"), "utf8"),
    ).toBe("built\n");
    await expect(stat(join(worktreePath, "build", "nested"))).rejects.toThrow();
    const remove = (confirmation?: string) =>
      removeWorktree(runner, coordination, {
        worktreePath: main,
        target: worktreePath,
        confirmation,
      });
    await writeFile(join(worktreePath, ".env"), "KEY=2\n");
    await expect(remove("automatic")).rejects.toMatchObject({ reason: "Busy" });
    const review = WorktreeChanged.parse(
      await remove().catch((failure: unknown) => failure),
    );
    expect(review.ignored).toEqual({ paths: [".env"], count: 1 });
    await remove(review.fingerprint);
    await create();
    const stale = join(worktreePath, "build", "stale");
    await mkdir(stale);
    await writeFile(join(stale, ".git"), "gitdir: gone\n");
    await writeFile(join(stale, "unsaved.md"), "unsaved");
    await expect(remove("automatic")).rejects.toMatchObject({ reason: "Busy" });
    await rm(stale, { recursive: true });

    await remove("automatic");

    await expect(stat(worktreePath)).rejects.toThrow();
    expect(await readFile(join(root, "outside", "kept.md"), "utf8")).toBe(
      "kept",
    );
  });

  it("creates branches in worktrees when the project says so, unless the caller chose", async () => {
    const { environment } = await openIsolatedTestEnvironment("rebase wt ");
    const repository = join(environment.home, "repository");
    await createRepository(repository);
    const { id, path } = await environment.remember(repository);
    const scope = { repositoryId: id, worktreePath: path };
    const startPoint = await git(repository, "rev-parse", "HEAD");
    const branches = environment.routes(RepositoryBranchesApi);
    await environment
      .routes(NewBranchWorktreeApi)
      .saveRepository({ repositoryId: id, value: true });

    const followed = await branches.create({
      ...scope,
      name: "followed",
      startPoint,
    });
    const plain = await branches.create({
      ...scope,
      name: "plain",
      startPoint,
      inWorktree: false,
    });

    expect(followed.worktreePath).toBe(
      join(
        environment.home,
        ".rebase",
        "worktrees",
        basename(path),
        "followed",
      ),
    );
    expect(plain.worktreePath).toBeUndefined();
  });
});

async function onTopic() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "rebase-wt-")));
  directories.push(root);
  const main = join(root, "main");
  const paths = { worktreesDirectory: join(root, "worktrees") };
  await createRepository(main, { commits: [] });
  await writeFile(join(main, "README.md"), "readme\n");
  await writeFile(join(main, ".git", "info", "exclude"), ".env\nbuild/\n");
  await git(main, "add", ".");
  await git(main, "commit", "-m", "initial");
  await git(main, "switch", "-c", "topic");
  const open = (worktreePath = main, name = "topic") =>
    openWorktree(
      runner,
      { coordination, paths },
      {
        repositoryId,
        worktreePath,
        start: { _tag: "Branch", name },
      },
    );
  return { root, main, open, paths };
}

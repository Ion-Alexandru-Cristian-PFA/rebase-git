import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  cloneRepository,
  createRepository,
  fastImport,
  git,
} from "#tests-support/git.ts";
import {
  openTestEnvironment,
  type RoutesClient,
} from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

describe("repository branches", () => {
  it("creates a branch at a commit and tracks a remote branch", async () => {
    const fixture = await createFixture();
    const base = await git(fixture.repositoryPath, "rev-parse", "main~1");

    const branch = await withBranches(fixture, ({ branches, repositoryId }) =>
      branches.create({
        name: "feature/next",
        repositoryId,
        startPoint: base,
        track: { name: "main", remote: "origin" },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(branch).toEqual({
      name: "feature/next",
      target: base,
      upstream: { ahead: 0, behind: 1, gone: false, name: "origin/main" },
    });
  });

  it("rejects invalid, taken, and folder-clashing names", async () => {
    const fixture = await createFixture();
    const head = await git(fixture.repositoryPath, "rev-parse", "HEAD");
    const invalid = ["bad..name", "-x", "HEAD", "@{-1}"];

    const failures = await withBranches(
      fixture,
      async ({ branches, repositoryId }) => {
        const failures: unknown[] = [];
        for (const name of [...invalid, "main", "spike/deeper"])
          failures.push(
            await branches
              .create({
                name,
                repositoryId,
                startPoint: head,
                worktreePath: fixture.repositoryPath,
              })
              .catch((failure: unknown) => failure),
          );
        return failures;
      },
    );

    expect(failures).toMatchObject([
      ...invalid.map((name) => ({ _tag: "InvalidBranchName", name })),
      { _tag: "BranchExists", name: "main" },
      { _tag: "BranchExists", name: "spike" },
    ]);
  });

  it("renames the current branch and keeps the worktree on it", async () => {
    const fixture = await createFixture();
    const target = await git(fixture.repositoryPath, "rev-parse", "main");

    const renamed = await withBranches(fixture, ({ branches, repositoryId }) =>
      branches.rename({
        expectedTarget: target,
        name: "main",
        newName: "trunk",
        repositoryId,
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(renamed).toMatchObject({
      branch: {
        name: "trunk",
        target,
        upstream: { name: "origin/main" },
        worktreePath: fixture.repositoryPath,
      },
      previousName: "main",
    });
    await expect(
      git(fixture.repositoryPath, "symbolic-ref", "--short", "HEAD"),
    ).resolves.toBe("trunk");
  });

  it("changes the remote branch a branch follows, removes it, and refuses one that is gone", async () => {
    const fixture = await createFixture();
    const [followed, unfollowed, again, missing] = await withBranches(
      fixture,
      async ({ branches, repositoryId }) => {
        const follow = (remoteBranch: string | null) =>
          branches.setUpstream({
            name: "topic",
            upstream:
              remoteBranch === null
                ? null
                : { name: remoteBranch, remote: "origin" },
            repositoryId,
            worktreePath: fixture.repositoryPath,
          });
        return [
          await follow("main"),
          await follow(null),
          await follow(null),
          await follow("missing").catch((failure: unknown) => failure),
        ];
      },
    );

    expect(followed).toMatchObject({ upstream: { name: "origin/main" } });
    expect(unfollowed).not.toHaveProperty("upstream");
    expect(again).toEqual(unfollowed);
    expect(missing).toEqual({ _tag: "RefMissing", name: "origin/missing" });
  });

  it("renames the unborn branch of an empty repository", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = join(root, "empty");
    await createRepository(repositoryPath, { commits: [] });

    const renamed = await withBranches(
      { repositoryPath },
      ({ branches, repositoryId }) =>
        branches.rename({
          name: "main",
          newName: "trunk",
          repositoryId,
          worktreePath: repositoryPath,
        }),
    );

    expect(renamed).toMatchObject({
      branch: { name: "trunk" },
      previousName: "main",
    });
    await expect(git(repositoryPath, "symbolic-ref", "HEAD")).resolves.toBe(
      "refs/heads/trunk",
    );
  });

  it("rejects renaming a branch held by another worktree or moved since it was read", async () => {
    const fixture = await createFixture();
    const topic = await git(fixture.repositoryPath, "rev-parse", "topic");
    const rename = (name: string, expectedTarget: string) =>
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.rename({
          expectedTarget,
          name,
          newName: `${name}-renamed`,
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      );

    await expect(rename("topic", topic)).rejects.toMatchObject({
      _tag: "BranchCheckedOutElsewhere",
      name: "topic",
      worktreePath: fixture.worktreePath,
    });
    await expect(rename("spike", topic)).rejects.toMatchObject({
      _tag: "BranchMoved",
      name: "spike",
    });
  });

  it("deletes a merged branch at once and returns its target for undo", async () => {
    const fixture = await createFixture();
    const merged = await git(fixture.repositoryPath, "rev-parse", "merged");

    const deleted = await withBranches(fixture, ({ branches, repositoryId }) =>
      branches.delete({
        branches: [{ local: { name: "merged", target: merged } }],
        force: false,
        repositoryId,
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(deleted).toEqual({
      deleted: [{ local: { name: "merged", target: merged } }],
      settings: [],
      unmerged: [],
    });
    await expect(
      git(fixture.repositoryPath, "branch", "--list", "merged"),
    ).resolves.toBe("");
  });

  it("restores a deleted branch with its settings after its upstream was pruned, and leaves a name taken since", async () => {
    const { repositoryPath } = await createFixture();
    const merged = await git(repositoryPath, "rev-parse", "merged");
    const spike = await git(repositoryPath, "rev-parse", "spike");
    await git(repositoryPath, "push", "-q", "-u", "origin", "merged");
    await git(repositoryPath, "config", "branch.merged.rebase", "true");
    await git(repositoryPath, "config", "branch.merged.description", "a\nb");
    const settings = () =>
      git(repositoryPath, "config", "--get-regexp", "^branch\\.merged\\.");
    const before = await settings();
    const targets = [
      { name: "merged", target: merged },
      { name: "spike", target: spike },
    ];

    const restored = await withBranches(
      { repositoryPath },
      async ({ branches, repositoryId }) => {
        const scope = { repositoryId, worktreePath: repositoryPath };
        const deleted = await branches.delete({
          ...scope,
          branches: targets.map((local) => ({ local })),
          force: true,
        });
        await git(
          repositoryPath,
          "update-ref",
          "-d",
          "refs/remotes/origin/merged",
        );
        await git(repositoryPath, "branch", "spike", merged);
        return branches.restore({
          ...scope,
          branches: targets.map((target) => ({
            ...target,
            entries:
              deleted.settings.find(({ name }) => name === target.name)
                ?.entries ?? [],
          })),
        });
      },
    );

    expect(restored).toEqual({ taken: ["spike"] });
    await expect(
      git(repositoryPath, "rev-parse", "merged", "spike"),
    ).resolves.toBe(`${merged}\n${merged}`);
    await expect(settings()).resolves.toBe(before);
  });

  it("keeps the settings of a branch it cannot restore", async () => {
    const { repositoryPath } = await createFixture();
    const target = await git(repositoryPath, "rev-parse", "merged");
    await git(repositoryPath, "branch", "-D", "merged");
    await git(repositoryPath, "branch", "merged/child", "main");
    await git(repositoryPath, "config", "branch.merged.description", "kept");

    await expect(
      withBranches({ repositoryPath }, ({ branches, repositoryId }) =>
        branches.restore({
          repositoryId,
          worktreePath: repositoryPath,
          branches: [
            {
              name: "merged",
              target,
              entries: [{ key: "description", value: "replaced" }],
            },
          ],
        }),
      ),
    ).rejects.toBeDefined();

    await expect(
      git(repositoryPath, "config", "--get-all", "branch.merged.description"),
    ).resolves.toBe("kept");
  });

  it("can be asked again after another Git process held the settings", async () => {
    const { repositoryPath } = await createFixture();
    const target = await git(repositoryPath, "rev-parse", "merged");
    await git(repositoryPath, "branch", "-D", "merged");
    const lock = join(repositoryPath, ".git", "config.lock");

    await withBranches(
      { repositoryPath },
      async ({ branches, repositoryId }) => {
        const restore = () =>
          branches.restore({
            repositoryId,
            worktreePath: repositoryPath,
            branches: [
              {
                name: "merged",
                target,
                entries: [{ key: "description", value: "kept" }],
              },
            ],
          });
        await writeFile(lock, "");
        await expect(restore()).rejects.toBeDefined();
        await rm(lock);
        await expect(restore()).resolves.toEqual({ taken: [] });
      },
    );

    await expect(
      git(repositoryPath, "config", "branch.merged.description"),
    ).resolves.toBe("kept");
  });

  it("lists the commits only on an unmerged branch, before and instead of deleting it, and deletes it once every one of them was reviewed", async () => {
    const fixture = await createFixture();
    const spike = await git(fixture.repositoryPath, "rev-parse", "spike");
    const branch = { local: { name: "spike", target: spike } };
    const remove = (count: number) =>
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.delete({
          branches: [branch],
          force: false,
          reviewed: [{ branch, count }],
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      );
    const unmerged = [
      {
        branch,
        commits: [
          { oid: spike, subject: "spike two" },
          { subject: "spike one" },
        ],
        count: 2,
      },
    ];

    await expect(
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.unmerged({
          branches: [branch],
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      ),
    ).resolves.toMatchObject(unmerged);
    await expect(remove(1)).resolves.toMatchObject({
      deleted: [],
      unmerged,
    });
    await expect(remove(2)).resolves.toEqual({
      deleted: [branch],
      settings: [],
      unmerged: [],
    });
  });

  it("deletes the safe branches of a selection in one request and keeps those whose commits would be lost", async () => {
    const fixture = await createFixture();
    await git(fixture.repositoryPath, "push", "-u", "origin", "merged");
    await git(fixture.repositoryPath, "branch", "spike-copy", "spike");
    const merged = await git(fixture.repositoryPath, "rev-parse", "merged");
    const spike = await git(fixture.repositoryPath, "rev-parse", "spike");
    const both = {
      local: { name: "merged", target: merged },
      remote: { name: "merged", remote: "origin", target: merged },
    };
    const spikes = [
      { local: { name: "spike", target: spike } },
      { local: { name: "spike-copy", target: spike } },
    ];
    const remove = (
      selection: readonly (typeof both | (typeof spikes)[number])[],
      force: boolean,
    ) =>
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.delete({
          branches: selection,
          force,
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      );

    await expect(remove([both, ...spikes], false)).resolves.toMatchObject({
      deleted: [both],
      unmerged: spikes.map((branch) => ({ branch, count: 2 })),
    });
    await expect(
      git(fixture.repositoryPath, "ls-remote", "--heads", "origin", "merged"),
    ).resolves.toBe("");
    await expect(
      git(
        fixture.repositoryPath,
        "branch",
        "--format=%(refname:short)",
        "--list",
        "merged",
        "spike*",
      ),
    ).resolves.toBe("spike\nspike-copy");

    await expect(remove(spikes, true)).resolves.toMatchObject({
      deleted: spikes,
      unmerged: [],
    });
    await expect(
      git(fixture.repositoryPath, "branch", "--list", "spike*"),
    ).resolves.toBe("");
  });

  it("rejects deleting a checked-out or moved branch", async () => {
    const fixture = await createFixture();
    const main = await git(fixture.repositoryPath, "rev-parse", "main");
    const topic = await git(fixture.repositoryPath, "rev-parse", "topic");
    const remove = (name: string, expectedTarget: string) =>
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.delete({
          branches: [{ local: { name, target: expectedTarget } }],
          force: true,
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      );

    await expect(remove("main", main)).rejects.toMatchObject({
      _tag: "BranchCheckedOutElsewhere",
      name: "main",
    });
    await expect(remove("topic", topic)).rejects.toMatchObject({
      _tag: "BranchCheckedOutElsewhere",
      worktreePath: fixture.worktreePath,
    });
    await expect(remove("spike", main)).rejects.toMatchObject({
      _tag: "BranchMoved",
      name: "spike",
    });
  });

  it.each(["topic", "lower"])(
    "rejects deleting %s while another worktree is rebasing it",
    async (name) => {
      const fixture = await createFixture();
      await git(fixture.worktreePath, "branch", "lower");
      await git(
        fixture.worktreePath,
        "commit",
        "--allow-empty",
        "-m",
        "Upper commit",
      );
      const target = await git(fixture.repositoryPath, "rev-parse", name);
      await expect(
        git(
          fixture.worktreePath,
          "rebase",
          "--update-refs",
          "--exec",
          "false",
          "main~1",
        ),
      ).rejects.toThrow();

      await expect(
        withBranches(fixture, ({ branches, repositoryId }) =>
          branches.delete({
            branches: [{ local: { name, target } }],
            force: true,
            repositoryId,
            worktreePath: fixture.repositoryPath,
          }),
        ),
      ).rejects.toEqual({
        _tag: "BranchCheckedOutElsewhere",
        name,
        worktreePath: fixture.worktreePath,
      });
      expect(await git(fixture.repositoryPath, "rev-parse", name)).toBe(target);
    },
  );

  it("deletes a branch locally and on the remote after warning about commits only there, even when it is the remote's default", async () => {
    const fixture = await createFixture();
    await git(fixture.repositoryPath, "push", "-u", "origin", "spike");
    await git(fixture.repositoryPath, "remote", "set-head", "origin", "spike");
    const spike = await git(fixture.repositoryPath, "rev-parse", "spike");
    const branch = {
      local: { name: "spike", target: spike },
      remote: { name: "spike", remote: "origin", target: spike },
    };
    const remove = (force: boolean) =>
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.delete({
          branches: [branch],
          force,
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      );

    await expect(remove(false)).resolves.toMatchObject({
      deleted: [],
      unmerged: [{ branch, count: 2 }],
    });
    await expect(remove(true)).resolves.toMatchObject({
      deleted: [branch],
      unmerged: [],
    });
    await expect(
      git(fixture.repositoryPath, "ls-remote", "--heads", "origin", "spike"),
    ).resolves.toBe("");
    await expect(
      git(fixture.repositoryPath, "branch", "--all", "--list", "*spike"),
    ).resolves.toBe("");
    await expect(
      git(
        fixture.repositoryPath,
        "config",
        "--get-regexp",
        "^branch\\.spike\\.",
      ),
    ).rejects.toThrow();
  });

  it("keeps a branch that was checked out while its remote copy was being deleted", async () => {
    const fixture = await createFixture();
    const { repositoryPath, worktreePath } = fixture;
    await git(repositoryPath, "push", "-u", "origin", "merged");
    const target = await git(repositoryPath, "rev-parse", "merged");

    await expect(
      withBranches(
        fixture,
        ({ branches, repositoryId }) =>
          branches.delete({
            branches: [
              {
                local: { name: "merged", target },
                remote: { name: "merged", remote: "origin", target },
              },
            ],
            force: false,
            repositoryId,
            worktreePath: repositoryPath,
          }),
        (runner) => ({
          ...runner,
          run: async (command) => {
            if (command.arguments[0] === "push")
              await git(worktreePath, "switch", "merged");
            return runner.run(command);
          },
        }),
      ),
    ).rejects.toMatchObject({
      _tag: "BranchCheckedOutElsewhere",
      name: "merged",
      worktreePath,
    });

    expect(await git(worktreePath, "rev-parse", "merged")).toBe(target);
  });

  it("refuses to delete a remote branch that someone else moved", async () => {
    const fixture = await createFixture();
    await git(fixture.repositoryPath, "push", "origin", "main:shared");
    await git(fixture.repositoryPath, "fetch", "origin");
    const seen = await git(
      fixture.repositoryPath,
      "rev-parse",
      "origin/shared",
    );
    const teammate = join(fixture.root, "teammate");
    await cloneRepository(join(fixture.root, "origin.git"), teammate, "-q");
    await git(teammate, "checkout", "-q", "shared");
    await git(teammate, "commit", "--allow-empty", "-m", "teammate work");
    await git(teammate, "push", "-q", "origin", "shared");

    await expect(
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.delete({
          branches: [
            { remote: { name: "shared", remote: "origin", target: seen } },
          ],
          force: true,
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      ),
    ).rejects.toMatchObject({ _tag: "BranchMoved", name: "origin/shared" });
    await expect(
      git(fixture.repositoryPath, "ls-remote", "--heads", "origin", "shared"),
    ).resolves.not.toBe("");
  });
  it("deletes every remote branch it can and reports exactly which ones when another one moved", async () => {
    const fixture = await createFixture();
    const origin = join(fixture.root, "origin.git");
    await git(fixture.repositoryPath, "remote", "add", "mirror", origin);
    await git(fixture.repositoryPath, "push", "-q", "-u", "origin", "merged");
    await git(fixture.repositoryPath, "push", "-q", "origin", "main:shared");
    await git(fixture.repositoryPath, "push", "-q", "origin", "main:kept");
    await git(fixture.repositoryPath, "fetch", "-q", "mirror");
    const merged = await git(fixture.repositoryPath, "rev-parse", "merged");
    const main = await git(fixture.repositoryPath, "rev-parse", "main");
    const teammate = join(fixture.root, "teammate");
    await cloneRepository(origin, teammate, "-q");
    await git(teammate, "checkout", "-q", "shared");
    await git(teammate, "commit", "--allow-empty", "-m", "teammate work");
    await git(teammate, "push", "-q", "origin", "shared");
    const both = {
      local: { name: "merged", target: merged },
      remote: { name: "merged", remote: "origin", target: merged },
    };

    const result = await withBranches(fixture, ({ branches, repositoryId }) =>
      branches.delete({
        branches: [
          both,
          { remote: { name: "kept", remote: "mirror", target: main } },
          { remote: { name: "shared", remote: "mirror", target: main } },
        ],
        force: true,
        repositoryId,
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(result).toMatchObject({
      deleted: [
        both,
        { remote: { name: "kept", remote: "mirror", target: main } },
      ],
      unmerged: [],
      failure: { _tag: "BranchMoved", name: "mirror/shared" },
    });
    await expect(
      git(
        fixture.repositoryPath,
        "ls-remote",
        "--heads",
        "origin",
        "merged",
        "kept",
        "shared",
      ),
    ).resolves.toMatch(/^\S+\trefs\/heads\/shared$/);
    await expect(
      git(fixture.repositoryPath, "branch", "--list", "merged"),
    ).resolves.toBe("");
  });

  it("deletes remote branches that are already gone from the remote along with the rest and keeps a tag of the same name", async () => {
    const fixture = await createFixture();
    await git(
      fixture.repositoryPath,
      "push",
      "-q",
      "-u",
      "origin",
      "merged",
      "main:kept",
      "main:refs/tags/merged",
    );
    await git(join(fixture.root, "origin.git"), "branch", "-D", "merged");
    const merged = await git(fixture.repositoryPath, "rev-parse", "merged");
    const main = await git(fixture.repositoryPath, "rev-parse", "main");
    const selection = [
      {
        local: { name: "merged", target: merged },
        remote: { name: "merged", remote: "origin", target: merged },
      },
      { remote: { name: "kept", remote: "origin", target: main } },
    ];

    await expect(
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.delete({
          branches: selection,
          force: true,
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      ),
    ).resolves.toMatchObject({ deleted: selection, unmerged: [] });
    await expect(
      git(
        fixture.repositoryPath,
        "branch",
        "--all",
        "--list",
        "*merged",
        "*kept",
      ),
    ).resolves.toBe("");
    await expect(
      git(fixture.repositoryPath, "ls-remote", "origin", "kept", "merged"),
    ).resolves.toMatch(/^\S+\trefs\/tags\/merged$/);
  });

  it("keeps a remote branch that one of several push URLs refused to delete", async () => {
    const fixture = await createFixture();
    const mirror = join(fixture.root, "mirror.git");
    await mkdir(mirror);
    await git(mirror, "init", "-q", "--bare", "-b", "main");
    await git(
      fixture.repositoryPath,
      "remote",
      "set-url",
      "--add",
      "--push",
      "origin",
      mirror,
    );
    await git(
      fixture.repositoryPath,
      "remote",
      "set-url",
      "--add",
      "--push",
      "origin",
      join(fixture.root, "origin.git"),
    );
    await git(fixture.repositoryPath, "push", "-q", "origin", "main:shared");
    await git(mirror, "update-ref", "refs/heads/shared", "shared~1");
    const main = await git(fixture.repositoryPath, "rev-parse", "main");

    await expect(
      withBranches(fixture, ({ branches, repositoryId }) =>
        branches.delete({
          branches: [
            { remote: { name: "shared", remote: "origin", target: main } },
          ],
          force: true,
          repositoryId,
          worktreePath: fixture.repositoryPath,
        }),
      ),
    ).rejects.toMatchObject({ _tag: "BranchMoved", name: "origin/shared" });
    await expect(git(mirror, "branch", "--list", "shared")).resolves.not.toBe(
      "",
    );
  });
});

async function withBranches<Value>(
  fixture: Pick<Fixture, "repositoryPath">,
  use: (dependencies: {
    readonly branches: RoutesClient<typeof RepositoryBranchesApi>;
    readonly repositoryId: string;
  }) => Promise<Value>,
  git?: (runner: GitCommandRunner) => GitCommandRunner,
) {
  const environment = await openTestEnvironment({ git });
  const repository = await environment.remember(fixture.repositoryPath);
  return use({
    branches: environment.routes(RepositoryBranchesApi),
    repositoryId: repository.id,
  });
}

async function createFixture(): Promise<Fixture> {
  const root = await createTemporaryDirectory();
  const originPath = join(root, "origin.git");
  const repositoryPath = join(root, "repository");
  const worktreePath = join(root, "topic worktree");
  await mkdir(originPath);
  await git(originPath, "init", "--bare", "-b", "main");
  await createRepository(repositoryPath, { commits: [] });
  await git(repositoryPath, "remote", "add", "origin", originPath);
  const commit = (branch: string, message: string, from?: string) =>
    `commit refs/heads/${branch}\ncommitter Rebase test <rebase@example.test> 0 +0000\ndata <<END\n${message}\nEND\n${from === undefined ? "" : `from ${from}\n`}\n`;
  await fastImport(
    repositoryPath,
    [
      commit("main", "initial"),
      "reset refs/heads/merged\nfrom refs/heads/main\n\n",
      commit("main", "second"),
      commit("spike", "spike one", "refs/heads/main"),
      commit("spike", "spike two"),
    ].join(""),
  );
  await git(repositoryPath, "push", "-u", "origin", "main");
  await git(repositoryPath, "worktree", "add", worktreePath, "-b", "topic");
  return { repositoryPath, root, worktreePath };
}

async function createTemporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "rebase branches "));
  onTestFinished(() => removeTemporaryDirectory(directory));
  return realpath(directory);
}

interface Fixture {
  readonly repositoryPath: string;
  readonly root: string;
  readonly worktreePath: string;
}

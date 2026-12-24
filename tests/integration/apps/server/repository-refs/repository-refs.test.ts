import {
  appendFile,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import {
  type CheckoutRepositoryRef,
  type RepositoryCheckedOut,
  type RepositoryRefs,
  RepositoryRefsApi,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type GitCommandRunner,
  gitFailed,
} from "#server/adapters/local-git/git-commands.ts";
import {
  commit,
  createRepository,
  fastImport,
  files,
  git,
} from "#tests-support/git.ts";
import { waitForObservation } from "#tests-support/observation.ts";
import { interruptGit, openTestEnvironment } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

describe("repository refs", () => {
  it("reads each remote provider", async () => {
    const fixture = await createFixture();
    await git(
      fixture.repositoryPath,
      "remote",
      "set-url",
      "origin",
      "git@github.com:alex/rebase.git",
    );
    await git(
      fixture.repositoryPath,
      "remote",
      "add",
      "upstream",
      "https://gitlab.com/team/rebase.git",
    );
    const result = await withRefsService(fixture, ({ refs }) => refs.read());
    expect(result.remoteProviders).toEqual([
      { remote: "origin", provider: "github" },
      { remote: "upstream", provider: "gitlab" },
    ]);
  });

  it("tells a remote upstream from a local one of the same name", async () => {
    const fixture = await createFixture();
    await git(fixture.repositoryPath, "branch", "--no-track", "origin/main");
    await git(
      fixture.repositoryPath,
      "branch",
      "--set-upstream-to=refs/heads/origin/main",
      "topic",
    );

    const { branches } = await withRefsService(fixture, ({ refs }) =>
      refs.read(),
    );

    const upstreamOf = (branch: string) =>
      branches.find(({ name }) => name === branch)?.upstream?.name;
    expect(upstreamOf("main")).toBe("origin/main");
    expect(upstreamOf("topic")).toBe("refs/heads/origin/main");
  });

  it("checks out the local branch of a remote one when another local branch has the remote's name", async () => {
    const fixture = await createFixture();
    await git(fixture.repositoryPath, "branch", "--no-track", "origin/feature");

    const { head } = await withRefsService(fixture, ({ refs, repositoryId }) =>
      refs.checkout({
        repositoryId,
        target: { _tag: "RemoteBranch", name: "feature", remote: "origin" },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(head.branch).toBe("feature");
  });

  it("reads branches with tracking, worktrees, remotes, and tags", async () => {
    const fixture = await createFixture();

    const refs = await withRefsService(fixture, ({ refs }) => refs.read());

    expect(refs.logicalRepositoryId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(refs.worktrees).toEqual([
      expect.objectContaining({
        head: expect.objectContaining({ branch: "main" }),
        main: true,
        path: fixture.repositoryPath,
      }),
      expect.objectContaining({
        head: expect.objectContaining({ branch: "topic" }),
        main: false,
        path: fixture.worktreePath,
      }),
    ]);
    expect(refs.branches).toEqual(
      expect.arrayContaining([
        {
          name: "main",
          target: expect.stringMatching(/^[0-9a-f]{40}$/),
          upstream: { ahead: 0, behind: 0, gone: false, name: "origin/main" },
          worktreePath: fixture.repositoryPath,
        },
        {
          name: "feature",
          target: expect.stringMatching(/^[0-9a-f]{40}$/),
          upstream: {
            ahead: 1,
            behind: 0,
            gone: false,
            name: "origin/feature",
          },
        },
        {
          name: "topic",
          target: expect.stringMatching(/^[0-9a-f]{40}$/),
          worktreePath: fixture.worktreePath,
        },
      ]),
    );
    expect(refs.remoteBranches).toEqual(
      expect.arrayContaining([
        {
          name: "main",
          remote: "origin",
          target: expect.stringMatching(/^[0-9a-f]{40}$/),
        },
        {
          name: "remote-only",
          remote: "origin",
          target: expect.stringMatching(/^[0-9a-f]{40}$/),
        },
      ]),
    );
    expect(refs.tags).toEqual([
      { name: "v1.0.0", target: expect.stringMatching(/^[0-9a-f]{40}$/) },
    ]);
    expect(refs.truncated).toEqual({
      branches: false,
      remoteBranches: false,
      tags: false,
    });
  });

  it("stops reading remote branches past the limit and keeps every remote's default branch", async () => {
    const repositoryPath = join(await createTemporaryDirectory(), "repository");
    await createRepository(repositoryPath);
    const head = await git(repositoryPath, "rev-parse", "HEAD");
    await writeFile(
      join(repositoryPath, ".git", "packed-refs"),
      [
        ...Array.from(
          { length: 20_001 },
          (_, index) => `refs/remotes/origin/b${index}`,
        ),
        "refs/remotes/upstream/main",
      ]
        .map((ref) => `${head} ${ref}\n`)
        .join(""),
    );
    await git(
      repositoryPath,
      "symbolic-ref",
      "refs/remotes/upstream/HEAD",
      "refs/remotes/upstream/main",
    );

    const refs = await withRefsService({ repositoryPath }, ({ refs }) =>
      refs.read(),
    );

    expect(refs.remoteDefaultBranches).toEqual([
      { name: "main", remote: "upstream" },
    ]);
    expect(refs.remoteBranches).toHaveLength(19_999);
    expect(refs.truncated).toEqual({
      branches: false,
      remoteBranches: true,
      tags: false,
    });
  });

  it("answers before counting many branches behind one upstream and publishes the counts later", async () => {
    const repositoryPath = await staleRepository(120);
    const release = Promise.withResolvers<void>();

    await withRefsService(
      { repositoryPath },
      async ({ events, refs, repositoryId }) => {
        const changed = vi.fn();
        const first = await refs.read();
        const upstreamOf = (read: RepositoryRefs, name: string) =>
          read.branches.find((branch) => branch.name === name)?.upstream;
        expect(upstreamOf(first, "main")).toMatchObject({ behind: 2 });
        const waiting = first.branches.filter(
          ({ upstream }) => upstream !== undefined && !("behind" in upstream),
        );
        expect(waiting).toHaveLength(71);
        const checkedOut = waiting[0]?.name ?? "";
        await git(
          repositoryPath,
          "symbolic-ref",
          "HEAD",
          `refs/heads/${checkedOut}`,
        );
        expect(upstreamOf(await refs.read(), checkedOut)).toMatchObject({
          behind: 2,
        });
        events.subscribe(changed);
        release.resolve();
        await waitForObservation(() =>
          expect(changed).toHaveBeenCalledWith(
            expect.any(Number),
            [repositoryId],
            "Refs",
          ),
        );

        const counted = await refs.read();
        expect(
          counted.branches
            .filter(({ name }) => name.startsWith("stale-"))
            .map(({ upstream }) => upstream),
        ).toEqual(
          Array(120).fill({
            ahead: 1,
            behind: 2,
            gone: false,
            name: "origin/main",
          }),
        );
        expect(upstreamOf(counted, "deleted")?.gone).toBe(true);
        expect(upstreamOf(counted, "synced")).toMatchObject({
          ahead: 0,
          behind: 0,
        });
      },
      (local) => ({
        ...local,
        run: async (command) => {
          if (command.arguments.includes("--stdin")) await release.promise;
          return local.run(command);
        },
      }),
    );
  });

  it("counts every branch with a Git too old to count them in one walk", async () => {
    const repositoryPath = await staleRepository(120);

    await withRefsService(
      { repositoryPath },
      async ({ refs }) => {
        await expect
          .poll(async () =>
            (await refs.read()).branches.filter(
              ({ upstream }) => upstream?.behind === 2,
            ),
          )
          .toHaveLength(121);
      },
      (local) => ({
        ...local,
        run: async (command) =>
          command.arguments.includes("--stdin")
            ? { exitCode: 129, stdout: "", stderr: "unknown option `stdin'" }
            : local.run(command),
      }),
    );
  });

  it("counts a branch on a later read after Git failed to count it", async () => {
    const repositoryPath = await staleRepository(1);
    let failing = true;

    await withRefsService(
      { repositoryPath },
      async ({ refs }) => {
        expect(await behindOf(refs, "main")).toBeUndefined();
        failing = false;
        await expect.poll(() => behindOf(refs, "main")).toBe(2);
      },
      (local) => ({
        ...local,
        run: async (command) => {
          if (
            failing &&
            command.arguments.some((value) => value.includes(":track"))
          )
            throw gitFailed("Timeout");
          return local.run(command);
        },
      }),
    );
  });

  it("drops a count when the upstream moves while Git counts", async () => {
    const repositoryPath = await staleRepository(1);
    const upstream = "refs/remotes/origin/main";
    const listed = await git(repositoryPath, "rev-parse", upstream);
    let moving = true;

    await withRefsService(
      { repositoryPath },
      async ({ refs }) => {
        expect(await behindOf(refs, "main")).toBeUndefined();
        await git(repositoryPath, "update-ref", upstream, listed);
        await expect.poll(() => behindOf(refs, "main")).toBe(2);
      },
      (local) => ({
        ...local,
        run: async (command) => {
          if (
            moving &&
            command.arguments.some((value) => value.includes(":track"))
          ) {
            moving = false;
            await git(repositoryPath, "update-ref", upstream, `${listed}~1`);
          }
          return local.run(command);
        },
      }),
    );
  });

  it("counts again when the shallow boundary moves", async () => {
    const repositoryPath = await staleRepository(1);
    const boundary = join(repositoryPath, ".git", "shallow");
    await writeFile(
      boundary,
      `${await git(repositoryPath, "rev-parse", "origin/main")}\n`,
    );

    await withRefsService({ repositoryPath }, async ({ refs }) => {
      expect(await behindOf(refs, "main")).toBe(1);
      await rm(boundary);
      expect(await behindOf(refs, "main")).toBe(2);
    });
  });

  it("restores staged, unstaged and untracked changes when checkout needs a stash", async () => {
    const fixture = await createFixture();
    const readme = join(fixture.repositoryPath, "README.md");
    await writeFile(join(fixture.repositoryPath, "notes.md"), "draft");
    await writeFile(readme, contents("staged"));
    await git(fixture.repositoryPath, "add", "README.md");
    await writeFile(readme, contents("edited"));

    const result = await withRefsService(fixture, ({ refs, repositoryId }) =>
      refs.checkout({
        repositoryId,
        target: { _tag: "LocalBranch", name: "feature" },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(result).toMatchObject({
      head: { branch: "feature" },
      stash: "restored",
      worktreePath: fixture.repositoryPath,
    });
    await expect(
      readFile(join(fixture.repositoryPath, "notes.md"), "utf8"),
    ).resolves.toBe("draft");
    await expect(
      git(fixture.repositoryPath, "show", ":README.md"),
    ).resolves.toBe(contents("staged", "feature"));
    await expect(readFile(readme, "utf8")).resolves.toBe(
      contents("edited", "feature"),
    );
    await expect(git(fixture.repositoryPath, "stash", "list")).resolves.toBe(
      "",
    );
  });

  it("refuses to replace an ignored file with the one a branch tracks and keeps local edits", async () => {
    const fixture = await createFixture();
    const { repositoryPath } = fixture;
    const secrets = join(repositoryPath, "secrets.env");
    await git(repositoryPath, "switch", "-c", "tracked");
    await writeFile(secrets, "from the branch\n");
    await git(repositoryPath, "add", "secrets.env");
    await git(repositoryPath, "commit", "-m", "Track secrets");
    await git(repositoryPath, "switch", "main");
    await writeFile(join(repositoryPath, ".git", "info", "exclude"), "*.env\n");
    await writeFile(secrets, "mine\n");
    await writeFile(join(repositoryPath, "README.md"), "edited\n");

    await expect(
      withRefsService(fixture, ({ refs, repositoryId }) =>
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "tracked" },
          worktreePath: repositoryPath,
        }),
      ),
    ).rejects.toMatchObject({ _tag: "CheckoutRejected" });

    expect(await readFile(secrets, "utf8")).toBe("mine\n");
    expect(await readFile(join(repositoryPath, "README.md"), "utf8")).toBe(
      "edited\n",
    );
    expect(await git(repositoryPath, "branch", "--show-current")).toBe("main");
    expect(await git(repositoryPath, "stash", "list")).toBe("");
  });

  it("preserves a staged edit undone on disk when switching to a branch named like a file", async () => {
    const fixture = await createFixture();
    const readme = join(fixture.repositoryPath, "README.md");
    await git(fixture.repositoryPath, "branch", "README.md");
    await writeFile(readme, "staged");
    await git(fixture.repositoryPath, "add", "README.md");
    await writeFile(readme, contents("hello"));

    const result = await withRefsService(fixture, ({ refs, repositoryId }) =>
      refs.checkout({
        repositoryId,
        target: { _tag: "LocalBranch", name: "README.md" },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(result).toMatchObject({
      head: { branch: "README.md" },
      stash: "none",
    });
    await expect(
      git(fixture.repositoryPath, "show", ":README.md"),
    ).resolves.toBe("staged");
    await expect(readFile(readme, "utf8")).resolves.toBe(contents("hello"));
  });

  it("keeps both snapshots in Stashes when only the staged edit conflicts", async () => {
    const fixture = await createFixture();
    const readme = join(fixture.repositoryPath, "README.md");
    await writeFile(readme, contents("hello", "staged"));
    await git(fixture.repositoryPath, "add", "README.md");
    await writeFile(readme, contents("working"));

    const result = await withRefsService(fixture, ({ refs, repositoryId }) =>
      refs.checkout({
        repositoryId,
        target: { _tag: "LocalBranch", name: "feature" },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(result).toMatchObject({
      head: { branch: "feature" },
      stash: {
        oid: await git(fixture.repositoryPath, "rev-parse", "stash"),
        outcome: "IndexConflict",
      },
    });
    await expect(
      git(fixture.repositoryPath, "show", "stash^2:README.md"),
    ).resolves.toBe(contents("hello", "staged"));
    await expect(
      git(fixture.repositoryPath, "show", "stash:README.md"),
    ).resolves.toBe(contents("working"));
  });

  it("reports a backup when the edits are restored but dropping the stash fails", async () => {
    const fixture = await createFixture();
    const readme = join(fixture.repositoryPath, "README.md");
    await writeFile(readme, contents("edited"));

    const result = await withRefsService(
      fixture,
      ({ refs, repositoryId }) =>
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "feature" },
          worktreePath: fixture.repositoryPath,
        }),
      interruptGit("stash drop", false),
    );

    expect(result.stash).toEqual({
      oid: await git(fixture.repositoryPath, "rev-parse", "stash"),
      outcome: "Backup",
    });
    await expect(readFile(readme, "utf8")).resolves.toBe(
      contents("edited", "feature"),
    );
  });

  it("points at the stash when Git is stopped while saving the edits", async () => {
    const fixture = await createFixture();
    await writeFile(
      join(fixture.repositoryPath, "README.md"),
      contents("edited"),
    );

    const failure = await withRefsService(
      fixture,
      ({ refs, repositoryId }) =>
        refs
          .checkout({
            repositoryId,
            target: { _tag: "LocalBranch", name: "feature" },
            worktreePath: fixture.repositoryPath,
          })
          .catch((error: unknown) => error),
      interruptGit("stash push", true),
    );

    expect(failure).toEqual({
      _tag: "CheckoutStashKept",
      stash: {
        oid: await git(fixture.repositoryPath, "rev-parse", "stash"),
        outcome: "SaveFailed",
      },
    });
  });

  it("restores each worktree's own auto-stash when checkouts overlap", async () => {
    const fixture = await createFixture();
    await writeFile(join(fixture.repositoryPath, "README.md"), "user edit");
    await git(fixture.repositoryPath, "stash", "push", "-m", "user stash");
    await writeFile(
      join(fixture.repositoryPath, "README.md"),
      contents("main edit"),
    );
    await writeFile(
      join(fixture.worktreePath, "README.md"),
      contents("topic edit"),
    );
    await git(fixture.repositoryPath, "branch", "spare-main", "feature");
    await git(fixture.repositoryPath, "branch", "spare-topic", "feature");

    const results = await withRefsService(fixture, ({ refs, repositoryId }) =>
      Promise.all([
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "spare-main" },
          worktreePath: fixture.repositoryPath,
        }),
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "spare-topic" },
          worktreePath: fixture.worktreePath,
        }),
      ]),
    );

    expect(results.map((result) => result.stash)).toEqual([
      "restored",
      "restored",
    ]);
    await expect(
      readFile(join(fixture.repositoryPath, "README.md"), "utf8"),
    ).resolves.toBe(contents("main edit", "feature"));
    await expect(
      readFile(join(fixture.worktreePath, "README.md"), "utf8"),
    ).resolves.toBe(contents("topic edit", "feature"));
    await expect(
      git(fixture.repositoryPath, "stash", "list", "--format=%s"),
    ).resolves.toBe("On main: user stash");
  });

  it("restores its own auto-stash when a foreign stash lands right after it", async () => {
    const fixture = await createFixture();
    await writeFile(
      join(fixture.repositoryPath, "README.md"),
      contents("mine"),
    );
    const racing = (local: GitCommandRunner): GitCommandRunner => ({
      ...local,
      run: async (command) => {
        const output = await local.run(command);
        if (
          command.arguments[0] === "stash" &&
          command.arguments[1] === "push"
        ) {
          await writeFile(join(fixture.repositoryPath, "notes.md"), "theirs");
          await git(
            fixture.repositoryPath,
            "stash",
            "push",
            "-u",
            "-m",
            "foreign",
          );
        }
        return output;
      },
    });

    const result = await withRefsService(
      fixture,
      ({ refs, repositoryId }) =>
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "feature" },
          worktreePath: fixture.repositoryPath,
        }),
      racing,
    );

    expect(result).toMatchObject({
      head: { branch: "feature" },
      stash: "restored",
    });
    await expect(
      readFile(join(fixture.repositoryPath, "README.md"), "utf8"),
    ).resolves.toBe(contents("mine", "feature"));
    await expect(
      git(fixture.repositoryPath, "stash", "list", "--format=%s"),
    ).resolves.toBe("On main: foreign");
  });

  it("detaches on a commit and carries local changes over", async () => {
    const fixture = await createFixture();
    const readme = join(fixture.repositoryPath, "README.md");
    await writeFile(readme, contents("edited"));
    const oid = await git(fixture.repositoryPath, "rev-parse", "feature~1");

    const result = await withRefsService(fixture, ({ refs, repositoryId }) =>
      refs.checkout({
        repositoryId,
        target: { _tag: "Commit", oid },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(result).toEqual({
      head: { commit: oid },
      stash: "restored",
      worktreePath: fixture.repositoryPath,
    });
    await expect(readFile(readme, "utf8")).resolves.toBe(
      contents("edited", "feature"),
    );
  });

  it("reports the commits a checkout from a detached HEAD leaves on no branch", async () => {
    const fixture = await createFixture();
    const { repositoryPath } = fixture;
    await git(repositoryPath, "switch", "--detach", "main");
    const commitLost = async (message: string) => {
      await git(repositoryPath, "commit", "--allow-empty", "-m", message);
      return git(repositoryPath, "rev-parse", "HEAD");
    };
    await commitLost("first");
    const oid = await commitLost("second");

    const [left, kept] = await withRefsService(
      fixture,
      async ({ refs, repositoryId }) => {
        const checkout = (target: CheckoutRepositoryRef["target"]) =>
          refs.checkout({ repositoryId, target, worktreePath: repositoryPath });
        const left = await checkout({ _tag: "LocalBranch", name: "main" });
        await git(repositoryPath, "branch", "keeper", oid);
        await checkout({ _tag: "Commit", oid });
        return [left, await checkout({ _tag: "LocalBranch", name: "main" })];
      },
    );

    expect(left).toMatchObject({ left: { oid, commits: 2 } });
    expect(kept).not.toHaveProperty("left");
  });

  it("refuses to check out a branch that another worktree holds", async () => {
    const fixture = await createFixture();

    await expect(
      withRefsService(fixture, ({ refs, repositoryId }) =>
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "topic" },
          worktreePath: fixture.repositoryPath,
        }),
      ),
    ).rejects.toMatchObject({
      _tag: "BranchCheckedOutElsewhere",
      name: "topic",
      worktreePath: fixture.worktreePath,
    });
  });

  it("creates a tracking branch from a remote branch and detaches on tags", async () => {
    const fixture = await createFixture();

    const results = await withRefsService(fixture, ({ refs, repositoryId }) =>
      (async () => {
        const tracked = await refs.checkout({
          repositoryId,
          target: {
            _tag: "RemoteBranch",
            name: "remote-only",
            remote: "origin",
          },
          worktreePath: fixture.repositoryPath,
        });
        const detached = await refs.checkout({
          repositoryId,
          target: { _tag: "Tag", name: "v1.0.0" },
          worktreePath: fixture.repositoryPath,
        });
        return { detached, refs: await refs.read(), tracked };
      })(),
    );

    expect(results.tracked).toMatchObject({
      head: { branch: "remote-only" },
      stash: "none",
    });
    expect(results.detached.head.branch).toBeUndefined();
    expect(results.refs.branches).toEqual(
      expect.arrayContaining([
        {
          name: "remote-only",
          target: expect.stringMatching(/^[0-9a-f]{40}$/),
          upstream: {
            ahead: 0,
            behind: 0,
            gone: false,
            name: "origin/remote-only",
          },
        },
      ]),
    );
  });

  it("says how far the local branch it opens for a remote one is behind and leaves it where it was", async () => {
    const fixture = await createFixture();
    const { repositoryPath } = fixture;
    const before = await git(repositoryPath, "rev-parse", "main");
    await git(repositoryPath, "branch", "--force", "late", "main");
    await git(
      repositoryPath,
      "update-ref",
      "refs/remotes/origin/late",
      "feature",
    );

    const checkedOut = await withRefsService(
      fixture,
      ({ refs, repositoryId }) =>
        refs.checkout({
          repositoryId,
          target: { _tag: "RemoteBranch", name: "late", remote: "origin" },
          worktreePath: repositoryPath,
        }),
    );

    expect(checkedOut).toMatchObject({
      head: { branch: "late", commit: before },
      behind: Number(
        await git(repositoryPath, "rev-list", "--count", "main..feature"),
      ),
    });
  });

  it("reads tags made at the same moment with the highest version first", async () => {
    const fixture = await createFixture();
    for (const name of ["v1.9.0", "v1.10.0", "v1.2.0"])
      await git(fixture.repositoryPath, "tag", "--no-sign", name, "main");

    const { tags } = await withRefsService(fixture, ({ refs }) => refs.read());

    expect(tags.map(({ name }) => name)).toEqual([
      "v1.10.0",
      "v1.9.0",
      "v1.2.0",
      "v1.0.0",
    ]);
  });

  it("detaches on a remote branch when the local branch tracks a local one of the same name", async () => {
    const fixture = await createFixture();
    await git(fixture.repositoryPath, "branch", "--no-track", "origin/feature");
    await git(
      fixture.repositoryPath,
      "branch",
      "--set-upstream-to=refs/heads/origin/feature",
      "feature",
    );

    const { head } = await withRefsService(fixture, ({ refs, repositoryId }) =>
      refs.checkout({
        repositoryId,
        target: { _tag: "RemoteBranch", name: "feature", remote: "origin" },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(head.branch).toBeUndefined();
  });

  it("detaches on a remote branch when the local branch tracks another remote", async () => {
    const fixture = await createFixture();
    await git(
      fixture.repositoryPath,
      "remote",
      "add",
      "upstream",
      fixture.repositoryPath,
    );
    await git(
      fixture.repositoryPath,
      "update-ref",
      "refs/remotes/upstream/feature",
      "main",
    );

    const result = await withRefsService(fixture, ({ refs, repositoryId }) =>
      refs.checkout({
        repositoryId,
        target: { _tag: "RemoteBranch", name: "feature", remote: "upstream" },
        worktreePath: fixture.repositoryPath,
      }),
    );

    expect(result.head.branch).toBeUndefined();
    await expect(
      git(fixture.repositoryPath, "rev-parse", "upstream/feature"),
    ).resolves.toBe(result.head.commit);
  });

  it("returns typed failures for unknown worktrees and refs", async () => {
    const fixture = await createFixture();

    await expect(
      withRefsService(fixture, ({ refs, repositoryId }) =>
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "feature" },
          worktreePath: join(fixture.root, "elsewhere"),
        }),
      ),
    ).rejects.toMatchObject({ _tag: "RepositoryRejected", reason: "Missing" });
    await expect(
      withRefsService(fixture, ({ refs, repositoryId }) =>
        refs.checkout({
          repositoryId,
          target: { _tag: "LocalBranch", name: "missing" },
          worktreePath: fixture.repositoryPath,
        }),
      ),
    ).rejects.toMatchObject({ _tag: "RefMissing", name: "missing" });
  });

  it("publishes an index change without a ref change when files are staged", async () => {
    const fixture = await createFixture();
    const changed = vi.fn();

    await withRefsService(fixture, async ({ events, refs, repositoryId }) => {
      events.subscribe(changed);
      await refs.read();
      let stages = 0;
      await waitForObservation(
        () =>
          expect(changed).toHaveBeenCalledWith(
            expect.any(Number),
            [repositoryId],
            "Index",
          ),
        async () => {
          stages += 1;
          await writeFile(
            join(fixture.repositoryPath, "staged.txt"),
            `staged ${stages}\n`,
          );
          await git(fixture.repositoryPath, "add", "staged.txt");
        },
      );
    });

    expect(changed).not.toHaveBeenCalledWith(
      expect.any(Number),
      expect.anything(),
      "Refs",
    );
  });
});

async function withRefsService<Value>(
  fixture: Pick<Fixture, "repositoryPath">,
  use: (dependencies: {
    readonly events: EnvironmentEventPublisher;
    readonly refs: {
      readonly checkout: (
        command: CheckoutRepositoryRef,
      ) => Promise<RepositoryCheckedOut>;
      readonly read: () => Promise<RepositoryRefs>;
    };
    readonly repositoryId: string;
  }) => Promise<Value>,
  git?: (git: GitCommandRunner) => GitCommandRunner,
) {
  const environment = await openTestEnvironment({ git });
  const repository = await environment.remember(fixture.repositoryPath);
  const { checkout, read } = environment.routes(RepositoryRefsApi);
  return use({
    events: environment.events,
    refs: {
      checkout,
      read: () => read({ repositoryId: repository.id }),
    },
    repositoryId: repository.id,
  });
}

function contents(first: string, last = "main") {
  return `${first}\n1\n2\n3\n4\n${last}`;
}

async function behindOf(
  refs: { readonly read: () => Promise<RepositoryRefs> },
  name: string,
) {
  const { branches } = await refs.read();
  return branches.find((branch) => branch.name === name)?.upstream?.behind;
}

async function staleRepository(count: number) {
  const repositoryPath = join(await createTemporaryDirectory(), "repository");
  await createRepository(repositoryPath, { commits: [] });
  const stale = Array.from({ length: count }, (_, index) => `stale-${index}`);
  await fastImport(
    repositoryPath,
    [
      commit("refs/heads/main", "base", null, ""),
      commit("refs/remotes/origin/main", "next", ":1", ""),
      commit("refs/remotes/origin/main", "latest", undefined, ""),
      ...stale.map((name) => commit(`refs/heads/${name}`, name, ":1", "")),
      "reset refs/heads/synced\nfrom refs/remotes/origin/main\n\n",
      "reset refs/heads/deleted\nfrom refs/heads/main\n\n",
    ].join(""),
  );
  await configureOrigin(repositoryPath, {
    ...Object.fromEntries(
      ["main", "synced", ...stale].map((name) => [name, "main"]),
    ),
    deleted: "deleted",
  });
  return repositoryPath;
}

function configureOrigin(
  repositoryPath: string,
  upstreams: Readonly<Record<string, string>>,
) {
  return appendFile(
    join(repositoryPath, ".git", "config"),
    [
      '[remote "origin"]\n\turl = missing\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
      ...Object.entries(upstreams).map(
        ([name, upstream]) =>
          `[branch "${name}"]\n\tremote = origin\n\tmerge = refs/heads/${upstream}\n`,
      ),
    ].join(""),
  );
}

async function createFixture(): Promise<Fixture> {
  const root = await createTemporaryDirectory();
  const repositoryPath = join(root, "repository");
  const worktreePath = join(root, "topic worktree");
  await createRepository(repositoryPath, { commits: [] });
  const readme = (last?: string) =>
    files({ "README.md": contents("hello", last) });
  await fastImport(
    repositoryPath,
    [
      commit("refs/heads/main", "initial", null, readme()),
      "reset refs/remotes/origin/main\nfrom refs/heads/main\n\n",
      "reset refs/tags/v1.0.0\nfrom refs/heads/main\n\n",
      commit("refs/heads/feature", "base", ":1", readme("feature")),
      "reset refs/remotes/origin/feature\nfrom refs/heads/feature\n\n",
      commit("refs/heads/feature", "ahead", undefined, ""),
      "reset refs/remotes/origin/remote-only\nfrom refs/heads/feature\n\n",
    ].join(""),
  );
  await configureOrigin(repositoryPath, { main: "main", feature: "feature" });
  await git(repositoryPath, "reset", "--hard");
  await git(repositoryPath, "worktree", "add", worktreePath, "-b", "topic");
  return { repositoryPath, root, worktreePath };
}

async function createTemporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "rebase refs "));
  onTestFinished(() => removeTemporaryDirectory(directory));
  return realpath(directory);
}

interface Fixture {
  readonly repositoryPath: string;
  readonly root: string;
  readonly worktreePath: string;
}

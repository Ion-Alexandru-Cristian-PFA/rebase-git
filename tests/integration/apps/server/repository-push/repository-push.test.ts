import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type PushBranch,
  type PushDestination,
  RepositoryPushApi,
} from "#contracts/repository-push/repository-push.contract.ts";
import {
  type GitCommandRunner,
  gitFailed,
} from "#server/adapters/local-git/git-commands.ts";
import { cloneRepository, createRepository, git } from "#tests-support/git.ts";
import {
  interruptGit,
  openTestEnvironment,
  openTestServer,
} from "#tests-support/server.ts";

async function fixture(wrap?: (runner: GitCommandRunner) => GitCommandRunner) {
  const environment = await openTestEnvironment({ git: wrap });
  const root = environment.home;
  const remote = join(root, "remote.git");
  const local = join(root, "local");
  const other = join(root, "other");
  await git(root, "init", "--bare", "-b", "main", remote);
  await createRepository(local);
  await git(local, "remote", "add", "origin", remote);
  await git(local, "push", "-u", "origin", "main");
  await cloneRepository(remote, other);
  const repositoryId = (await environment.remember(local)).id;
  const service = environment.routes(RepositoryPushApi);
  const changes = environment.routes(RepositoryChangesApi);
  const scope = { repositoryId, worktreePath: local };
  const push = async (
    branch: string,
    destination: PushDestination = { remote: "origin", branch },
    options: Partial<Pick<PushBranch, "setUpstream" | "mode">> = {},
  ) =>
    service.push({
      ...scope,
      branch,
      destination,
      setUpstream: false,
      mode: {
        _tag: "FastForward",
        sourceOid: await tip(local, `refs/heads/${branch}`),
      },
      ...options,
    });
  const failure = (pushed: Promise<unknown>) =>
    pushed.catch((rejected: unknown) => rejected);
  const tip = (path: string, ref: string) => git(path, "rev-parse", ref);
  return {
    root,
    remote,
    local,
    other,
    service,
    changes,
    scope,
    push,
    failure,
    tip,
  };
}

async function commit(path: string, message: string) {
  await git(path, "commit", "--allow-empty", "-m", message);
  return git(path, "rev-parse", "HEAD");
}

describe("pushing branches", () => {
  it("publishes a new branch and tracks it", async () => {
    const f = await fixture();
    await git(f.local, "switch", "-c", "topic");
    const pushed = await commit(f.local, "topic work");

    const result = await f.push("topic", undefined, { setUpstream: true });

    expect(result).toEqual({
      destination: { remote: "origin", branch: "topic" },
      target: pushed,
    });
    expect(await f.tip(f.remote, "refs/heads/topic")).toBe(pushed);
    expect(
      await git(f.local, "rev-parse", "--abbrev-ref", "topic@{upstream}"),
    ).toBe("origin/topic");
  });

  it("publishes only the commit that was shown and refuses one the branch dropped", async () => {
    const f = await fixture();
    await git(f.local, "switch", "-c", "topic");
    const sourceOid = await commit(f.local, "shown");
    const publish = () =>
      f.push("topic", undefined, {
        setUpstream: true,
        mode: { _tag: "FastForward", sourceOid },
      });
    const later = await commit(f.local, "made later");
    await git(f.local, "update-ref", `refs/heads/${sourceOid}`, later);

    await publish();

    expect(await f.tip(f.remote, "refs/heads/topic")).toBe(sourceOid);
    expect(
      await git(f.local, "rev-parse", "--abbrev-ref", "topic@{upstream}"),
    ).toBe("origin/topic");
    await git(f.local, "reset", "--hard", "main");
    expect(await f.failure(publish())).toMatchObject({ reason: "SourceMoved" });
  });

  it("pushes to an explicit branch without changing the upstream", async () => {
    const f = await fixture();
    const pushed = await commit(f.local, "review copy");

    await f.push("main", { remote: "origin", branch: "review/main" });

    expect(await f.tip(f.remote, "refs/heads/review/main")).toBe(pushed);
    expect(await f.tip(f.local, "refs/remotes/origin/review/main")).toBe(
      pushed,
    );
    expect(
      await git(f.local, "rev-parse", "--abbrev-ref", "main@{upstream}"),
    ).toBe("origin/main");
  });

  it("rejects a push when the remote has commits the branch lacks", async () => {
    const f = await fixture();
    const theirs = await commit(f.other, "their work");
    await git(f.other, "push", "origin", "main");
    await commit(f.local, "my work");

    expect(await f.failure(f.push("main"))).toMatchObject({
      reason: "NonFastForward",
    });
    expect(await f.tip(f.remote, "refs/heads/main")).toBe(theirs);
  });

  it("force pushes a rewritten branch with the reviewed remote tip", async () => {
    const f = await fixture();
    await commit(f.local, "draft");
    await git(f.local, "push", "origin", "main");
    await git(f.local, "reset", "--hard", "HEAD~1");
    const rewritten = await commit(f.local, "rewritten");
    const reviewed = await f.tip(f.local, "refs/remotes/origin/main");

    await f.push("main", undefined, {
      mode: {
        _tag: "ForceWithLease",
        sourceOid: rewritten,
        expectedOid: reviewed,
      },
    });

    expect(await f.tip(f.remote, "refs/heads/main")).toBe(rewritten);
  });

  it("lists what a force push removes and tells a dropped commit from one that was never pulled", async () => {
    const f = await fixture();
    const base = await f.tip(f.local, "HEAD");
    const compare = async () =>
      f.service.remoteOnly({
        ...f.scope,
        branch: "main",
        tip: base,
        remoteOid: await f.tip(f.local, "refs/remotes/origin/main"),
      });
    await commit(f.other, "teammate work");
    await git(f.other, "push", "origin", "main");
    await git(f.local, "fetch", "origin");
    const neverPulled = await compare();

    await git(f.local, "merge", "--ff-only", "origin/main");
    await git(f.local, "reset", "--hard", base);

    expect(neverPulled).toEqual({
      commits: [
        {
          oid: await f.tip(f.remote, "refs/heads/main"),
          subject: "teammate work",
          author: expect.any(String),
        },
      ],
      leftByBranch: false,
    });
    expect(await compare()).toEqual({ ...neverPulled, leftByBranch: true });
  });

  it("rejects a force push when a second writer moved the remote after review", async () => {
    const f = await fixture();
    const reviewed = await f.tip(f.local, "refs/remotes/origin/main");
    await git(f.local, "commit", "--amend", "--allow-empty", "-m", "rewritten");
    const sourceOid = await f.tip(f.local, "HEAD");
    const theirs = await commit(f.other, "their work");
    await git(f.other, "push", "origin", "main");

    expect(
      await f.failure(
        f.push("main", undefined, {
          mode: { _tag: "ForceWithLease", sourceOid, expectedOid: reviewed },
        }),
      ),
    ).toMatchObject({ reason: "LeaseRejected" });
    expect(await f.tip(f.remote, "refs/heads/main")).toBe(theirs);
  });

  it("rejects a force push when the branch moved or was left after review", async () => {
    const f = await fixture();
    const expectedOid = await f.tip(f.remote, "refs/heads/main");
    const reviewed = await commit(f.local, "reviewed");
    const forcePush = (sourceOid: string) =>
      f.failure(
        f.push("main", undefined, {
          mode: { _tag: "ForceWithLease", sourceOid, expectedOid },
        }),
      );

    const later = await commit(f.local, "later");
    expect(await forcePush(reviewed)).toMatchObject({ reason: "SourceMoved" });
    await git(f.local, "switch", "-c", "topic");
    expect(await forcePush(later)).toMatchObject({ reason: "SourceMoved" });
    expect(await f.tip(f.remote, "refs/heads/main")).toBe(expectedOid);
  });

  it("reports a remote hook rejection with the hook's message", async () => {
    const f = await fixture();
    const hook = join(f.remote, "hooks", "pre-receive");
    await writeFile(
      hook,
      "#!/bin/sh\necho 'name must match JIRA-123' >&2\nexit 1\n",
    );
    await chmod(hook, 0o755);
    await commit(f.local, "unreviewed");

    const rejected = await f.failure(f.push("main"));

    expect(rejected).toMatchObject({ reason: "HookDeclined" });
    expect(JSON.stringify(rejected)).toContain("name must match JIRA-123");
  });

  it("pushes the commit it started with while a later one is made", async () => {
    const pushStarted = Promise.withResolvers<void>();
    const committed = Promise.withResolvers<void>();
    const f = await fixture((runner) => ({
      ...runner,
      run: async (command) => {
        if (command.arguments[0] === "push") {
          pushStarted.resolve();
          await committed.promise;
        }
        return runner.run(command);
      },
    }));
    const pushed = await commit(f.local, "pushed");
    await writeFile(join(f.local, "later.txt"), "later\n");
    const scope = { ...f.scope, amend: false };

    const pushing = f.push("main");
    await pushStarted.promise;
    await git(f.local, "config", "user.name", "Test");
    await git(f.local, "config", "user.email", "test@example.com");
    const { revision } = await f.changes.read(scope);
    await f.changes.commit({ ...scope, revision, message: "later" });
    committed.resolve();

    await expect(pushing).resolves.toMatchObject({ target: pushed });
    expect(await f.tip(f.remote, "refs/heads/main")).toBe(pushed);
  });

  it("refuses to push while a merge is in progress", async () => {
    const f = await fixture();
    await writeFile(join(f.local, "file.txt"), "main\n");
    await git(f.local, "add", "file.txt");
    await git(f.local, "commit", "-m", "main");
    await git(f.local, "switch", "-c", "side", "HEAD~1");
    await writeFile(join(f.local, "file.txt"), "side\n");
    await git(f.local, "add", "file.txt");
    await git(f.local, "commit", "-m", "side");
    await git(f.local, "switch", "main");
    await git(f.local, "merge", "side").catch(() => undefined);

    expect(await f.failure(f.push("main"))).toMatchObject({
      _tag: "RepositoryRejected",
      reason: "Incompatible",
    });
    expect(await f.tip(f.remote, "refs/heads/main")).not.toBe(
      await f.tip(f.local, "refs/heads/main"),
    );
  });

  it("rejects a remote that does not exist", async () => {
    const f = await fixture();

    expect(
      await f.failure(
        f.push("main", { remote: "--upload-pack=x", branch: "main" }),
      ),
    ).toMatchObject({ reason: "RemoteMissing" });
  });

  it("reports a push that reached the remote before Git stopped as pushed", async () => {
    const f = await fixture((runner) => ({
      ...runner,
      run: async (command) => {
        if (command.arguments[0] !== "push") return runner.run(command);
        await runner.run({
          ...command,
          arguments: ["push", f.remote, "refs/heads/main:refs/heads/main"],
        });
        throw gitFailed("Timeout");
      },
    }));
    const pushed = await commit(f.local, "arrived");

    await expect(f.push("main")).resolves.toMatchObject({
      target: pushed,
    });
    expect(await f.tip(f.local, "refs/remotes/origin/main")).toBe(pushed);
  });

  it("reports a push Git never ran as a Git failure", async () => {
    const f = await fixture(interruptGit("push", false));
    const remote = await f.tip(f.remote, "refs/heads/main");
    await commit(f.local, "stays local");

    expect(await f.failure(f.push("main"))).toMatchObject({
      _tag: "RepositoryRejected",
      reason: "GitFailed",
    });
    expect(await f.tip(f.remote, "refs/heads/main")).toBe(remote);
  });

  it("verifies a cancelled publication and completes its upstream settings without widening fetch", async () => {
    const f = await fixture();
    const destination = { remote: "origin", branch: "topic" };
    await git(f.local, "remote", "set-branches", "origin", "main");
    await git(f.local, "remote", "set-url", "origin", f.other);
    await git(f.local, "remote", "set-url", "--push", "origin", f.remote);
    await git(f.local, "switch", "-c", "topic");
    await git(f.local, "config", "branch.topic.remote", "origin");
    const target = await commit(f.local, "published");
    await git(f.local, "push", f.remote, "topic");

    const verified = await f.service.verify({
      ...f.scope,
      destination,
      publish: { branch: "topic", target },
    });

    expect(verified).toBe(target);
    expect(await f.tip(f.local, "origin/topic")).toBe(target);
    expect(await git(f.local, "config", "branch.topic.merge")).toBe(
      "refs/heads/topic",
    );
    expect(
      await git(f.local, "config", "--get-all", "remote.origin.fetch"),
    ).toBe("+refs/heads/main:refs/remotes/origin/main");
  });

  it("reconciles the tracking branch after a cancelled push", async () => {
    const pushStarted = Promise.withResolvers<void>();
    let remote = "";
    const server = await openTestServer({
      git: (runner) => ({
        ...runner,
        run: async (command) => {
          if (command.arguments[0] !== "push") return runner.run(command);
          await runner.run({
            ...command,
            arguments: ["push", remote, "refs/heads/main:refs/heads/main"],
          });
          pushStarted.resolve();
          const { signal } = command;
          return new Promise((_, reject) =>
            signal?.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            }),
          );
        },
      }),
    });
    remote = join(server.home, "remote.git");
    const local = join(server.home, "local");
    await git(server.home, "init", "--bare", "-b", "main", remote);
    await createRepository(local);
    await git(local, "remote", "add", "origin", remote);
    await git(local, "push", "-u", "origin", "main");
    const requests = server.requests(server.owner);
    const { id: repositoryId } = await requests(RepositoryCatalogApi.remember, {
      path: local,
    });
    const pushed = await commit(local, "arrived");
    const cancel = new AbortController();

    const pushing = requests(
      RepositoryPushApi.push,
      {
        repositoryId,
        worktreePath: local,
        branch: "main",
        destination: { remote: "origin", branch: "main" },
        setUpstream: false,
        mode: { _tag: "FastForward", sourceOid: pushed },
      },
      { signal: cancel.signal },
    );
    await pushStarted.promise;
    cancel.abort();
    await pushing.catch(() => undefined);

    await expect
      .poll(() => git(local, "rev-parse", "refs/remotes/origin/main"))
      .toBe(pushed);
  });
});

describe("adding a remote", () => {
  it("adds origin only when the remote answers", async () => {
    const f = await fixture();
    await git(f.local, "remote", "remove", "origin");
    const remote = pathToFileURL(f.remote).href;
    const add = (url: string) => f.service.addRemote({ ...f.scope, url });

    expect(await f.failure(add(`${remote}-missing`))).toMatchObject({
      _tag: "PushRejected",
      reason: "RemoteMissing",
    });
    expect(await git(f.local, "remote")).toBe("");

    await add(remote);

    expect(await git(f.local, "remote", "get-url", "origin")).toBe(remote);
  });
});

describe("pushing tags", () => {
  it("publishes the chosen tags and reports the ones the remote already has", async () => {
    const f = await fixture();
    await git(f.local, "tag", "-a", "v1.0", "-m", "Release 1.0");
    await git(f.local, "tag", "--no-sign", "v1.1");
    await git(f.local, "tag", "--no-sign", "local-only");
    const pushTags = (tags: readonly string[]) =>
      f.service.pushTags({ ...f.scope, remote: "origin", tags });

    await expect(pushTags(["v1.0"])).resolves.toEqual({
      remote: "origin",
      pushed: ["v1.0"],
      upToDate: [],
    });
    await expect(pushTags(["v1.0", "v1.1"])).resolves.toEqual({
      remote: "origin",
      pushed: ["v1.1"],
      upToDate: ["v1.0"],
    });
    expect(await f.tip(f.remote, "refs/tags/v1.0")).toBe(
      await f.tip(f.local, "refs/tags/v1.0"),
    );
    expect(await git(f.remote, "tag", "--list")).toBe("v1.0\nv1.1");
  });

  it("asks before a tag publishes commits no branch of the remote has, and again when the tag moves", async () => {
    const f = await fixture();
    await commit(f.local, "unpublished");
    await git(f.local, "tag", "--no-sign", "early");
    const push = (confirmation?: string) =>
      f.service.pushTags({
        ...f.scope,
        remote: "origin",
        tags: ["early"],
        ...(confirmation === undefined ? {} : { confirmation }),
      });
    const ask = z.object({
      _tag: z.literal("TagsUnpublished"),
      commits: z.int(),
      fingerprint: z.string(),
    });

    const first = ask.parse(await f.failure(push()));
    expect(first.commits).toBe(1);
    expect(await git(f.remote, "tag", "--list")).toBe("");

    await commit(f.local, "moved");
    await git(f.local, "tag", "--no-sign", "--force", "early");
    const moved = ask.parse(await f.failure(push(first.fingerprint)));
    expect(moved.commits).toBe(2);

    await expect(push(moved.fingerprint)).resolves.toMatchObject({
      pushed: ["early"],
    });
    expect(await f.tip(f.remote, "refs/tags/early")).toBe(
      await f.tip(f.local, "HEAD"),
    );
  });

  it("always asks when tags go to another address than the one it fetches from", async () => {
    const f = await fixture();
    const fork = join(f.root, "public.git");
    await git(f.root, "init", "--bare", "-b", "main", fork);
    await git(f.local, "remote", "set-url", "--push", "origin", fork);
    await git(f.local, "tag", "--no-sign", "private");
    const push = (confirmation = "") =>
      f.service.pushTags({
        ...f.scope,
        remote: "origin",
        tags: ["private"],
        confirmation,
      });

    const asked = z
      .object({ commits: z.null(), fingerprint: z.string() })
      .parse(await f.failure(push()));
    expect(await git(fork, "tag", "--list")).toBe("");

    await expect(push(asked.fingerprint)).resolves.toMatchObject({
      pushed: ["private"],
    });
  });

  it("does not call an interrupted tag push done when only the address it fetches from has the tag", async () => {
    const f = await fixture(interruptGit("push", false));
    const fork = join(f.root, "public.git");
    await git(f.root, "init", "--bare", "-b", "main", fork);
    await git(f.local, "tag", "--no-sign", "v1.0");
    await git(f.local, "push", "origin", "v1.0");
    await git(f.local, "remote", "set-url", "--push", "origin", fork);
    const push = (confirmation = "") =>
      f.service.pushTags({
        ...f.scope,
        remote: "origin",
        tags: ["v1.0"],
        confirmation,
      });
    const { fingerprint } = z
      .object({ fingerprint: z.string() })
      .parse(await f.failure(push()));

    expect(await f.failure(push(fingerprint))).toMatchObject({
      reason: "GitFailed",
    });
  });

  it("says which tags arrived when only some of the addresses take them", async () => {
    const f = await fixture();
    const fork = join(f.root, "public.git");
    await git(f.root, "init", "--bare", "-b", "main", fork);
    await commit(f.other, "their release");
    await git(f.other, "tag", "--no-sign", "v2.0");
    await git(f.other, "push", "origin", "v2.0");
    await git(f.local, "remote", "set-url", "--add", "origin", fork);
    await git(f.local, "tag", "--no-sign", "v2.0");
    const push = (confirmation = "") =>
      f.service.pushTags({
        ...f.scope,
        remote: "origin",
        tags: ["v2.0"],
        confirmation,
      });
    const { fingerprint } = z
      .object({ fingerprint: z.string() })
      .parse(await f.failure(push()));

    expect(await f.failure(push(fingerprint))).toMatchObject({
      _tag: "PushRejected",
      reason: "PartlyPushed",
      detail: "v2.0",
    });
    expect(await git(fork, "tag", "--list")).toBe("v2.0");
  });

  it("publishes the tagged commit even when a branch is named after it", async () => {
    const f = await fixture();
    const published = await f.tip(f.local, "main");
    await git(f.local, "tag", "--no-sign", "v1.0");
    const hidden = await commit(f.local, "private");
    await git(f.local, "update-ref", `refs/heads/${published}`, hidden);

    await f.service.pushTags({ ...f.scope, remote: "origin", tags: ["v1.0"] });

    expect(await f.tip(f.remote, "refs/tags/v1.0")).toBe(published);
  });

  it.each([
    ["a commit the remote has", "HEAD~1"],
    ["a tree", "HEAD^{tree}"],
  ])("pushes nothing when a confirmed tag moved to %s", async (_, target) => {
    const f = await fixture();
    await commit(f.local, "unpublished");
    await git(f.local, "tag", "--no-sign", "early");
    const push = (confirmation?: string) =>
      f.service.pushTags({
        ...f.scope,
        remote: "origin",
        tags: ["early"],
        ...(confirmation === undefined ? {} : { confirmation }),
      });
    const { fingerprint } = z
      .object({ fingerprint: z.string() })
      .parse(await f.failure(push()));
    await git(f.local, "tag", "--no-sign", "--force", "early", target);

    expect(await f.failure(push(fingerprint))).toMatchObject({
      _tag: "PushRejected",
      reason: "SourceMoved",
    });
    expect(await git(f.remote, "tag", "--list")).toBe("");
  });

  it("pushes none of the tags when the remote has one of them on another commit", async () => {
    const f = await fixture();
    await commit(f.other, "their release");
    await git(f.other, "tag", "--no-sign", "v2.0");
    await git(f.other, "push", "origin", "refs/tags/v2.0");
    await git(f.local, "tag", "--no-sign", "v2.0");
    await git(f.local, "tag", "--no-sign", "v2.1");

    expect(
      await f.failure(
        f.service.pushTags({
          ...f.scope,
          remote: "origin",
          tags: ["v2.0", "v2.1"],
        }),
      ),
    ).toMatchObject({ reason: "TagExists", detail: "v2.0" });
    expect(await git(f.remote, "tag", "--list")).toBe("v2.0");
  });

  it("reports tags that reached the remote before Git stopped as pushed and tags Git never sent as a Git failure", async () => {
    const pushTag = async (applied: boolean) => {
      const f = await fixture(interruptGit("push", applied));
      await git(f.local, "tag", "-a", "v3.0", "-m", "Release 3.0");
      const pushed = f.service.pushTags({
        ...f.scope,
        remote: "origin",
        tags: ["v3.0"],
      });
      return { f, pushed };
    };

    const applied = await pushTag(true);
    await expect(applied.pushed).resolves.toEqual({
      remote: "origin",
      pushed: ["v3.0"],
      upToDate: [],
    });

    const untouched = await pushTag(false);
    await expect(untouched.pushed).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "GitFailed",
    });
    expect(await git(untouched.f.remote, "tag", "--list")).toBe("");
  });
});

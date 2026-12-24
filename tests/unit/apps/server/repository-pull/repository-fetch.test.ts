import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vite-plus/test";
import { createEnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  type GitCommandRunner,
  gitFailed,
} from "#server/adapters/local-git/git-commands.ts";
import { createCommandProgress } from "#server/features/command-progress/command-progress.ts";
import {
  type AfterFetch,
  acquireRepositoryFetch,
} from "#server/features/repository-pull/repository-fetch.ts";
import type { RepositoryAccess } from "#server/repository/repository-access.ts";
import { catalogEntry, repositoryId } from "#tests-support/fixtures.ts";

const linkedId = "00000000-0000-4000-8000-000000000002";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("repository fetch", () => {
  it("fetches when a repository is first shown and again on its interval while a client listens", async () => {
    const { fetch, git, events } = withFetch({ setting: "inherit" });

    await fetch.status(repositoryId);
    await vi.advanceTimersByTimeAsync(0);
    expect(git.fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(git.fetch).toHaveBeenCalledTimes(1);
    const unsubscribe = events.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(300_000);
    expect(git.fetch).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("shares one Git fetch between callers of linked worktrees", async () => {
    const { fetch, git } = withFetch({});
    const finish = Promise.withResolvers<void>();
    git.fetch.mockImplementation(async () => {
      await finish.promise;
      return output();
    });

    const first = fetch.fetch(repositoryId, "main");
    const second = fetch.fetch(linkedId, "main");
    await vi.advanceTimersByTimeAsync(0);
    expect(git.fetch).toHaveBeenCalledOnce();
    finish.resolve();

    expect(await first).toMatchObject({ fetching: false });
    expect(await second).toMatchObject({ fetching: false });
  });

  it("fetches every remote a checked-out branch tracks and keeps their failures apart", async () => {
    const { fetch, git } = withFetch({
      branches: [
        ["refs/heads/main", "*", "/repo", "origin"],
        ["refs/heads/fix", " ", "/linked", "upstream"],
        ["refs/heads/old", " ", "", "fork"],
      ],
    });
    git.fetch.mockImplementation(async ({ arguments: [, , , remote] }) => {
      if (remote === "upstream") throw gitFailed("Timeout");
      return output();
    });
    const fetched = () =>
      git.fetch.mock.calls.map(
        ([
          {
            arguments: [, , , remote],
          },
        ]) => remote,
      );

    await fetch.status(repositoryId);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetched()).toEqual(["origin", "upstream"]);

    git.fetch.mockClear();
    await fetch.fetch(repositoryId, "main");
    await fetch.fetch(repositoryId, "old");
    await expect(fetch.fetch(repositoryId, "fix")).rejects.toMatchObject({
      reason: "Timeout",
    });
    expect(fetched()).toEqual(["origin", "fork", "upstream"]);
    expect(await fetch.status(repositoryId)).toMatchObject({
      fetching: false,
      failure: { reason: "Timeout" },
    });
  });

  it("fetches a branch's own remote while the previous checkout's remote is still fetching", async () => {
    const branches = [["refs/heads/main", "*", "/repo", "origin"]];
    const { fetch, git } = withFetch({ setting: "0", branches });
    const origin = Promise.withResolvers<void>();
    git.fetch.mockImplementationOnce(async () => {
      await origin.promise;
      return output();
    });

    const first = fetch.fetch(repositoryId, "main");
    await vi.advanceTimersByTimeAsync(0);
    branches.splice(0, 1, ["refs/heads/topic", "*", "/repo", "fork"]);
    await fetch.fetch(repositoryId, "topic");

    expect(git.fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        arguments: ["fetch", "--progress", "--", "fork"],
      }),
    );
    origin.resolve();
    await first;
  });

  it("fetches nothing for a pull of a branch that tracks a local branch", async () => {
    const { fetch, git } = withFetch({
      setting: "0",
      branches: [
        ["refs/heads/main", "*", "/repo", "origin"],
        ["refs/heads/topic", " ", "", "."],
      ],
    });

    await fetch.fetch(repositoryId, "topic");

    expect(git.fetch).not.toHaveBeenCalled();
  });

  it("fails a pull's fetch and retries the scheduled one when Git cannot list the remotes", async () => {
    const { fetch, git, events } = withFetch({});
    onTestFinished(events.subscribe(() => {}));
    git.branches.mockRejectedValueOnce(gitFailed("Timeout"));
    git.branches.mockRejectedValueOnce(gitFailed("Timeout"));

    await fetch.status(repositoryId);
    await expect(fetch.fetch(repositoryId, "main")).rejects.toMatchObject({
      _tag: "FetchFailed",
      reason: "Timeout",
    });
    expect(git.fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(git.fetch).toHaveBeenCalledOnce();
  });

  it("starts no scheduled fetch when it is disabled while Git lists the remotes", async () => {
    const { fetch, git } = withFetch({});
    const listed = Promise.withResolvers<ReturnType<typeof output>>();
    git.branches.mockImplementationOnce(() => listed.promise);

    await fetch.status(repositoryId);
    await fetch.configure(repositoryId, { _tag: "Disabled" });
    listed.resolve(output());
    await vi.advanceTimersByTimeAsync(0);

    expect(git.fetch).not.toHaveBeenCalled();
  });

  it("starts no scheduled fetch once it is disabled", async () => {
    const { fetch, git } = withFetch({
      branches: [
        ["refs/heads/main", "*", "/repo", "origin"],
        ["refs/heads/fix", " ", "/linked", "upstream"],
      ],
    });
    const origin = Promise.withResolvers<void>();
    git.fetch.mockImplementationOnce(async () => {
      await origin.promise;
      return output();
    });

    await fetch.status(repositoryId);
    await vi.advanceTimersByTimeAsync(0);
    await fetch.configure(repositoryId, { _tag: "Disabled" });
    origin.resolve();
    await vi.advanceTimersByTimeAsync(0);

    expect(git.fetch).toHaveBeenCalledOnce();
    expect(await fetch.status(repositoryId)).toMatchObject({ fetching: false });
  });

  it.each([
    [
      "fatal: Authentication failed for 'https://example.test/'",
      "Authentication",
    ],
    ["ssh: Could not resolve hostname example.test", "Network"],
    ["fatal: repository 'https://example.test/' not found", "RemoteMissing"],
    ["fatal: 'gone' does not appear to be a git repository", "RemoteMissing"],
    ["fatal: refusing to fetch into the current branch", "Failed"],
  ])("reports %s as %s with Git's own words", async (detail, reason) => {
    const { fetch, git } = withFetch({ setting: "0" });
    git.fetch.mockRejectedValueOnce(gitFailed("Failed", detail));

    await expect(fetch.fetch(repositoryId, "main")).rejects.toEqual({
      _tag: "FetchFailed",
      reason,
      detail,
    });
  });

  it("reports failed fetches, including runner defects, and recovers", async () => {
    const { fetch, git, events } = withFetch({});
    const changed = vi.fn();
    events.subscribe(changed);
    git.fetch
      .mockRejectedValueOnce(new Error("defect"))
      .mockRejectedValueOnce(gitFailed("Timeout"));

    await expect(fetch.fetch(repositoryId, "main")).rejects.toEqual({
      _tag: "FetchFailed",
      reason: "Failed",
      detail: "",
    });
    await expect(fetch.fetch(repositoryId, "main")).rejects.toMatchObject({
      _tag: "FetchFailed",
      reason: "Timeout",
    });
    expect(await fetch.status(repositoryId)).not.toHaveProperty("fetchedAt");
    expect(await fetch.status(repositoryId)).toMatchObject({
      failure: { _tag: "FetchFailed", reason: "Timeout" },
    });
    const recovered = await fetch.fetch(repositoryId, "main");
    expect(recovered).not.toHaveProperty("failure");
    expect(recovered.fetchedAt).toBe(Date.now());
    expect(changed).toHaveBeenCalledWith(
      expect.any(Number),
      [repositoryId],
      "Fetch",
    );
  });

  it("keeps skipped worktrees through a failed cleanup until a successful scan clears them", async () => {
    const { fetch, afterFetch } = withFetch({ setting: "0" });
    afterFetch
      .mockResolvedValueOnce(["/linked"])
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([]);

    await fetch.fetch(repositoryId, "main");
    await fetch.fetch(repositoryId, "main");
    expect((await fetch.status(repositoryId)).skippedWorktrees).toEqual([
      "/linked",
    ]);
    await fetch.fetch(repositoryId, "main");
    expect((await fetch.status(repositoryId)).skippedWorktrees).toBeUndefined();
  });

  it("replaces the schedule when configured and stops when disabled", async () => {
    const { fetch, git, events } = withFetch({ setting: "0" });
    events.subscribe(() => {});

    await fetch.configure(repositoryId, { _tag: "Interval", seconds: 10 });
    await vi.advanceTimersByTimeAsync(5_000);
    await fetch.configure(repositoryId, { _tag: "Interval", seconds: 20 });
    await vi.advanceTimersByTimeAsync(19_000);
    expect(git.fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(git.fetch).toHaveBeenCalledOnce();
    await fetch.configure(repositoryId, { _tag: "Disabled" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(git.fetch).toHaveBeenCalledOnce();
    expect(git.configured).toEqual(["10", "20", "0"]);
  });
});

function output(stdout = "") {
  return { exitCode: 0, stdout, stderr: "" };
}

function withFetch(options: {
  readonly setting?: string;
  readonly branches?: readonly (readonly string[])[];
}) {
  const git = {
    fetch: vi.fn<GitCommandRunner["run"]>(async () => output()),
    branches: vi.fn(async () =>
      output(options.branches?.map((fields) => fields.join("\0")).join("\n")),
    ),
    configured: [] as string[],
  };
  const runner: GitCommandRunner = {
    stream: async function* () {},
    run: async (command) => {
      if (command.arguments[0] === "fetch") return git.fetch(command);
      if (command.arguments[0] === "for-each-ref") return git.branches();
      const [, , key, value] = command.arguments;
      if (key === "rebase.autoFetchIntervalSeconds" && value !== undefined)
        git.configured.push(value);
      return output(options.setting ?? "inherit");
    },
  };
  const access: RepositoryAccess = {
    repository: async (id) =>
      catalogEntry({
        id,
        logicalRepositoryId: repositoryId,
        path: id === linkedId ? "/linked" : "/repo",
      }),
    worktrees: async () => [],
    requireWorktree: async () => {},
  };
  const events = createEnvironmentEventPublisher();
  const afterFetch = vi.fn<AfterFetch>(async () => []);
  const fetch = acquireRepositoryFetch({
    access,
    afterFetch,
    coordination: {
      run: (_directory, _policy, operation) => operation(),
      operation: () => {
        throw new Error("Fetch never reads operations.");
      },
    },
    events,
    git: runner,
    progress: createCommandProgress(),
  });
  onTestFinished(fetch.close);
  return { fetch, git, events, afterFetch };
}

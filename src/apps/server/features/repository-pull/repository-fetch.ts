import type { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  type FetchFailed,
  type RepositoryFetchSetting,
  type RepositoryFetchStatus,
  RepositoryPullApi,
} from "#contracts/repository-pull/repository-pull.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import { inRequest } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import type { CommandProgress } from "#server/features/command-progress/command-progress.ts";
import { defaultPruneArguments } from "#server/features/repository-pull/fetch-prune.ts";
import { parseForEachRef } from "#server/features/repository-refs/git/parse-for-each-ref.ts";
import { remoteProblem } from "#server/repository/git-rejection.ts";
import type { RepositoryAccess } from "#server/repository/repository-access.ts";
import type { RepositoryCoordination } from "#server/repository/repository-coordination.ts";

const defaultIntervalSeconds = 300;
const silentFetchMilliseconds = 120_000;
const unknownRemote = "";
const localRemote = ".";
const maximumFetchedRepositories = 32;
const settingKey = "rebase.autoFetchIntervalSeconds";

interface FetchedRepository {
  readonly path: string;
  readonly repositoryIds: Set<string>;
  readonly paths: Map<string, string>;
  readonly stopped: AbortController;
  setting: RepositoryFetchSetting;
  readonly failures: Map<string, FetchFailed>;
  readonly waiting: Set<string>;
  readonly fetching: Map<string, Promise<FetchFailed | undefined>>;
  settles?: boolean;
  fetchedAt?: number;
  skippedWorktrees?: readonly string[];
  timer?: NodeJS.Timeout | undefined;
}

export type RepositoryFetch = ReturnType<typeof acquireRepositoryFetch>;

export type AfterFetch = (
  directory: string,
  repositoryIds: readonly string[],
) => Promise<readonly string[] | undefined>;

export function acquireRepositoryFetch({
  access,
  afterFetch,
  coordination,
  events,
  git,
  progress,
}: {
  readonly access: RepositoryAccess;
  readonly afterFetch: AfterFetch;
  readonly coordination: RepositoryCoordination;
  readonly events: EnvironmentEventPublisher;
  readonly git: GitCommandRunner;
  readonly progress: CommandProgress;
}) {
  const withLock = createLock();
  const repositories = new Map<string, FetchedRepository>();
  let closed = false;

  const status = (repository: FetchedRepository): RepositoryFetchStatus => {
    const [failure] = repository.failures.values();
    return {
      fetching: !idle(repository),
      defaultIntervalSeconds,
      setting: repository.setting,
      ...(repository.skippedWorktrees === undefined
        ? {}
        : { skippedWorktrees: repository.skippedWorktrees }),
      ...(failure === undefined ? {} : { failure }),
      ...(repository.fetchedAt === undefined
        ? {}
        : { fetchedAt: repository.fetchedAt }),
    };
  };
  const publish = (repository: FetchedRepository) =>
    events.publishChanged([...repository.repositoryIds], "Fetch");

  const idle = ({ waiting, fetching }: FetchedRepository) =>
    waiting.size === 0 && fetching.size === 0;

  const schedule = (repository: FetchedRepository) => {
    clearTimeout(repository.timer);
    repository.timer = undefined;
    if (
      closed ||
      repository.stopped.signal.aborted ||
      !idle(repository) ||
      repository.setting._tag === "Disabled"
    )
      return;
    const seconds =
      repository.setting._tag === "Interval"
        ? repository.setting.seconds
        : defaultIntervalSeconds;
    repository.timer = setTimeout(() => tick(repository), seconds * 1_000);
  };

  const tick = (repository: FetchedRepository) => {
    if (events.listening()) fetchCheckedOut(repository);
    else schedule(repository);
  };

  const settle = async (repository: FetchedRepository) => {
    const skipped = await afterFetch(repository.path, [
      ...repository.repositoryIds,
    ]);
    if (repository.stopped.signal.aborted || skipped === undefined) return;
    if (skipped.length > 0) repository.skippedWorktrees = skipped;
    else if (repository.skippedWorktrees !== undefined)
      delete repository.skippedWorktrees;
    else return;
    publish(repository);
  };

  const fetchCheckedOut = (repository: FetchedRepository) => {
    const { failures, path, stopped, waiting } = repository;
    const run = async () => {
      const { checkedOut } = await readTrackedRemotes(git, path, {
        signal: stopped.signal,
      });
      if (repository.setting._tag === "Disabled") return;
      for (const remote of failures.keys())
        if (!checkedOut.has(remote)) failures.delete(remote);
      for (const remote of checkedOut) waiting.add(remote);
      for (const remote of checkedOut)
        if (waiting.has(remote)) await begin(repository, remote);
    };
    run()
      .catch(() => undefined)
      .finally(() => schedule(repository));
  };

  const begin = (repository: FetchedRepository, remote: string) => {
    const running = repository.fetching.get(remote);
    repository.waiting.delete(remote);
    if (running !== undefined) return running;
    clearTimeout(repository.timer);
    repository.timer = undefined;
    const signal = repository.stopped.signal;
    const fetching = inRequest(
      {
        procedure: RepositoryPullApi.fetch._tag,
        signal,
        ...firstRepositoryId(repository),
      },
      () =>
        runFetch(
          git,
          coordination,
          repository.path,
          remote,
          progress.reporter(
            repository.repositoryIds,
            RepositoryPullApi.fetch._tag,
          ),
          signal,
        ).then((failure) =>
          withLock(async () => {
            repository.fetching.delete(remote);
            if (failure === undefined) {
              repository.failures.delete(remote);
              repository.settles = true;
              repository.fetchedAt = Date.now();
            } else repository.failures.set(remote, failure);
            publish(repository);
            schedule(repository);
            if (repository.settles && idle(repository) && !signal.aborted) {
              repository.settles = false;
              void settle(repository).catch(() => undefined);
            }
            return failure;
          }),
        ),
    );
    fetching.catch(() => undefined);
    repository.fetching.set(remote, fetching);
    publish(repository);
    return fetching;
  };

  const register = (repositoryId: string) =>
    withLock(async () => {
      const entry = await access.repository(repositoryId);
      const key = entry.logicalRepositoryId ?? entry.id;
      const known = repositories.get(key);
      const moved =
        known?.paths.has(repositoryId) === true &&
        known.paths.get(repositoryId) !== entry.path;
      if (known !== undefined && moved) stop(known);
      if (known !== undefined && !moved) {
        known.repositoryIds.add(repositoryId);
        known.paths.set(repositoryId, entry.path);
        repositories.delete(key);
        repositories.set(key, known);
        return known;
      }
      const repository: FetchedRepository = {
        path: entry.path,
        failures: new Map(),
        waiting: new Set(),
        fetching: new Map(),
        repositoryIds: new Set([...(known?.repositoryIds ?? []), repositoryId]),
        paths: new Map([[repositoryId, entry.path]]),
        stopped: new AbortController(),
        setting: await readFetchSetting(git, entry.path),
      };
      repositories.delete(key);
      repositories.set(key, repository);
      evictOldest();
      if (repository.setting._tag !== "Disabled") fetchCheckedOut(repository);
      return repository;
    });

  const stop = (repository: FetchedRepository) => {
    clearTimeout(repository.timer);
    repository.timer = undefined;
    repository.stopped.abort();
  };

  const evictOldest = () => {
    const oldest = repositories.entries().next().value;
    if (repositories.size <= maximumFetchedRepositories || oldest === undefined)
      return;
    repositories.delete(oldest[0]);
    stop(oldest[1]);
  };

  return {
    status: async (repositoryId: string) =>
      status(await register(repositoryId)),
    fetch: async (repositoryId: string, branch: string, chosen?: string) => {
      const repository = await register(repositoryId);
      const { remoteOf } = await readTrackedRemotes(git, repository.path).catch(
        (error: unknown) => {
          throw isGitFailed(error) ? fetchFailed(error) : error;
        },
      );
      const remote = chosen ?? remoteOf(branch);
      if (remote === localRemote) return status(repository);
      const { fetching } = await withLock(async () => ({
        fetching: begin(repository, remote),
      }));
      const failure = await fetching;
      if (failure !== undefined) throw failure;
      return status(repository);
    },
    configure: async (
      repositoryId: string,
      setting: RepositoryFetchSetting,
    ) => {
      const repository = await register(repositoryId);
      return withLock(async () => {
        await writeFetchSetting(git, repository.path, setting);
        repository.setting = setting;
        if (setting._tag === "Disabled") repository.waiting.clear();
        schedule(repository);
        publish(repository);
        return status(repository);
      });
    },
    close: () => {
      closed = true;
      for (const repository of repositories.values()) stop(repository);
      repositories.clear();
    },
  };
}

function firstRepositoryId(repository: FetchedRepository) {
  const [repositoryId] = repository.repositoryIds;
  return repositoryId === undefined ? {} : { repositoryId };
}

function createLock() {
  let tail: Promise<unknown> = Promise.resolve();
  return <Value>(run: () => Promise<Value>) => {
    const result = tail.then(run);
    tail = result.catch(() => undefined);
    return result;
  };
}

async function readTrackedRemotes(
  git: GitCommandRunner,
  path: string,
  options: { readonly signal?: AbortSignal } = {},
) {
  const output = await runRepositoryGit(
    git,
    path,
    [
      "for-each-ref",
      "--format=%(refname)%00%(HEAD)%00%(worktreepath)%00%(upstream:remotename)",
      "refs/heads",
    ],
    options,
  );
  const branches = parseForEachRef(output).map(
    ([ref = "", head, worktreePath, remote = ""]) => ({
      ref,
      head: head === "*",
      checkedOut: worktreePath !== "",
      remote,
    }),
  );
  const known = (remote = unknownRemote) =>
    remote !== unknownRemote && remote !== localRemote;
  const checkedOut = new Set(
    branches.flatMap(({ checkedOut, remote }) =>
      checkedOut && known(remote) ? [remote] : [],
    ),
  );
  const current = branches.find(({ head }) => head)?.remote;
  if (!known(current) && !checkedOut.has("origin"))
    checkedOut.add(unknownRemote);
  return {
    checkedOut,
    remoteOf: (branch: string) =>
      branches.find(({ ref }) => ref === `refs/heads/${branch}`)?.remote ??
      unknownRemote,
  };
}

async function runFetch(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  path: string,
  remote: string,
  report: (output: string) => void,
  signal: AbortSignal,
): Promise<FetchFailed | undefined> {
  try {
    await coordination.run(
      path,
      {
        name: "fetch",
        locks: ["remote"],
        duringOperation: "proceed",
      },
      async () =>
        runRepositoryGit(
          git,
          path,
          [
            "fetch",
            "--progress",
            ...(remote === unknownRemote ? [] : ["--", remote]),
          ],
          {
            globalArguments: await defaultPruneArguments(git, path),
            timeoutMilliseconds: silentFetchMilliseconds,
            timeoutRestartsOnProgress: true,
            progress: report,
            signal,
          },
        ),
    );
    return undefined;
  } catch (error) {
    if (signal.aborted) throw error;
    return fetchFailed(error);
  }
}

function fetchFailed(error: unknown): FetchFailed {
  if (!isGitFailed(error))
    return { _tag: "FetchFailed", reason: "Failed", detail: "" };
  const { reason, detail } = error;
  return {
    _tag: "FetchFailed",
    reason: reason === "Failed" ? (remoteProblem(detail) ?? reason) : reason,
    detail: detail.slice(0, 2_048),
  };
}

async function readFetchSetting(
  git: GitCommandRunner,
  path: string,
): Promise<RepositoryFetchSetting> {
  let output: string;
  try {
    output = await runRepositoryGit(
      git,
      path,
      ["config", "--local", "--get", settingKey],
      { exitCodes: [0, 1] },
    );
  } catch (error) {
    throw isGitFailed(error) ? settingsUnavailable() : error;
  }
  const value = output.trim();
  const seconds = Number(value);
  return value === "0"
    ? { _tag: "Disabled" }
    : Number.isInteger(seconds) && seconds > 0 && seconds <= 86_400
      ? { _tag: "Interval", seconds }
      : { _tag: "Inherit" };
}

async function writeFetchSetting(
  git: GitCommandRunner,
  path: string,
  setting: RepositoryFetchSetting,
) {
  const value =
    setting._tag === "Disabled"
      ? "0"
      : setting._tag === "Interval"
        ? String(setting.seconds)
        : "inherit";
  try {
    await runRepositoryGit(git, path, ["config", "--local", settingKey, value]);
  } catch (error) {
    throw isGitFailed(error) ? settingsUnavailable() : error;
  }
}

function settingsUnavailable(): RepositoryRejected {
  return repositoryRejected(
    "GitFailed",
    "Could not access repository fetch settings.",
  );
}

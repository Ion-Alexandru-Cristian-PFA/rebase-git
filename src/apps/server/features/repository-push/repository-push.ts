import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type {
  PushBranch,
  PushDestination,
  PushTags,
  RemoteBranchUpdated,
  TagsPushed,
  TagsUnpublished,
} from "#contracts/repository-push/repository-push.contract.ts";
import { RepositoryPushApi } from "#contracts/repository-push/repository-push.contract.ts";
import {
  currentRequest,
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
  uninterruptible,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandOutput,
  type GitCommandRunner,
  type GitFailed,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  classifyPushFailure,
  pushError,
  pushRefStatus,
} from "#server/features/repository-push/git/push-failures.ts";
import { reconcileRemoteBranch } from "#server/features/repository-push/git/reconcile-remote-branch.ts";
import { readRemoteOnlyCommits } from "#server/features/repository-push/git/remote-only-commits.ts";
import { fingerprint } from "#server/repository/comparison/fingerprint.ts";

const pushTimeoutMilliseconds = 6 * 60 * 60_000;

async function pushRemoteBranch(
  git: GitCommandRunner,
  command: PushBranch,
): Promise<RemoteBranchUpdated> {
  const directory = command.worktreePath;
  const destinationRef = `refs/heads/${command.destination.branch}`;
  const target = command.mode.sourceOid;
  const [, tip] = await Promise.all([
    requireDestination(git, directory, command.destination),
    readBranchTip(git, directory, command.branch),
  ]);
  if (command.mode._tag === "ForceWithLease")
    await requireReviewedSource(git, directory, command.branch, tip === target);
  else if (tip !== target && !(await contains(git, directory, tip, target)))
    throw sourceMoved(command.branch);
  await runPush(
    git,
    directory,
    [
      ...(command.mode._tag === "ForceWithLease"
        ? [`--force-with-lease=${destinationRef}:${command.mode.expectedOid}`]
        : []),
      command.destination.remote,
      `${target}^{commit}:${destinationRef}`,
    ],
    command.destination,
    target,
  );
  if (command.setUpstream)
    await uninterruptible(() => trackDestination(git, directory, command));
  return { destination: command.destination, target };
}

async function contains(
  git: GitCommandRunner,
  directory: string,
  tip: string,
  commit: string,
) {
  const missing = await runRepositoryGit(
    git,
    directory,
    ["rev-list", "--max-count=1", commit, "--not", tip],
    { exitCodes: [0, 128] },
  );
  return missing.trim() === "";
}

async function trackDestination(
  git: GitCommandRunner,
  directory: string,
  { branch, destination }: PushBranch,
) {
  if ((await findBranchTip(git, directory, branch)) === undefined) return;
  for (const [key, value] of [
    ["remote", destination.remote],
    ["merge", `refs/heads/${destination.branch}`],
  ] as const)
    await runRepositoryGit(git, directory, [
      "config",
      "--local",
      `branch.${branch}.${key}`,
      value,
    ]);
}

async function pushTagsToRemote(
  git: GitCommandRunner,
  { confirmation, worktreePath, remote, tags }: PushTags,
): Promise<TagsPushed> {
  const refs = tags.map((tag) => `refs/tags/${tag}`);
  await requireRemote(git, worktreePath, remote);
  const objects = await readTagObjects(git, worktreePath, refs);
  await requirePublished(git, worktreePath, remote, objects, confirmation);
  let output: GitCommandOutput;
  try {
    output = await git.run({
      directory: worktreePath,
      arguments: [
        "push",
        "--porcelain",
        "--atomic",
        remote,
        ...refs.map((ref) => `${objects.get(ref)?.object ?? ref}:${ref}`),
      ],
      timeoutMilliseconds: pushTimeoutMilliseconds,
    });
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    await requireRemoteTags(git, worktreePath, remote, objects, error);
    return { remote, pushed: [...tags], upToDate: [] };
  }
  const statuses = tags.map((tag, index) => ({
    tag,
    status: pushRefStatus(output.stdout, refs[index] ?? ""),
  }));
  if (output.exitCode === 0)
    return {
      remote,
      pushed: statuses
        .filter(({ status }) => status?.flag !== "=")
        .map(({ tag }) => tag),
      upToDate: statuses
        .filter(({ status }) => status?.flag === "=")
        .map(({ tag }) => tag),
    };
  const existing = statuses
    .filter(({ status }) => status?.summary.includes("(already exists)"))
    .map(({ tag }) => tag);
  throw existing.length > 0
    ? pushError("TagExists", existing.join(", "))
    : classifyPushFailure(output, refs[0] ?? "");
}

interface TagObject {
  readonly object: string;
  readonly commit: string | undefined;
}

async function readTagObjects(
  git: GitCommandRunner,
  directory: string,
  refs: readonly string[],
): Promise<ReadonlyMap<string, TagObject>> {
  const output = await runRepositoryGit(git, directory, [
    "for-each-ref",
    "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)",
    ...refs,
  ]);
  const wanted = new Set(refs);
  return new Map(
    output.split("\n").flatMap((line): [string, TagObject][] => {
      const [ref = "", object = "", type, peeled, peeledType] =
        line.split("\0");
      if (!wanted.has(ref)) return [];
      const commit =
        type === "commit"
          ? object
          : peeledType === "commit"
            ? peeled
            : undefined;
      return [[ref, { object, commit }]];
    }),
  );
}

async function requirePublished(
  git: GitCommandRunner,
  directory: string,
  remote: string,
  tags: ReadonlyMap<string, TagObject>,
  confirmation: string | undefined,
) {
  const [fetchUrls, pushUrls] = await Promise.all([
    readRemoteUrls(git, directory, remote, []),
    readRemoteUrls(git, directory, remote, ["--push"]),
  ]);
  const current = fingerprint(
    remote,
    ...pushUrls,
    ...[...tags].flatMap(([ref, { object }]) => [ref, object]),
  );
  if (confirmation === current) return;
  const tagged = [...tags.values()].flatMap(({ commit }) => commit ?? []);
  const counts =
    tagged.length === 0
      ? []
      : await Promise.all(
          pushUrls.map((url) =>
            url === fetchUrls[0]
              ? countCommits(git, directory, [
                  ...tagged,
                  "--not",
                  `--remotes=${remote}`,
                ])
              : countMissingAt(git, directory, url, tagged),
          ),
        );
  const commits = Math.max(0, ...counts);
  if (commits > 0)
    throw {
      _tag: "TagsUnpublished",
      commits,
      fingerprint: current,
    } satisfies TagsUnpublished;
  if (confirmation !== undefined)
    throw pushError("SourceMoved", "The tags changed after you confirmed.");
}

async function readRemoteUrls(
  git: GitCommandRunner,
  directory: string,
  remote: string,
  options: readonly string[],
) {
  const urls = await runRepositoryGit(git, directory, [
    "remote",
    "get-url",
    "--all",
    ...options,
    remote,
  ]);
  return urls.split("\n").filter(Boolean);
}

async function countMissingAt(
  git: GitCommandRunner,
  directory: string,
  url: string,
  tagged: readonly string[],
) {
  const listed = await listRemoteRefs(git, directory, url, [
    "--heads",
    "--tags",
  ]);
  const published = listed
    .split("\n")
    .flatMap((line) => line.split("\t")[0] || []);
  return countCommits(
    git,
    directory,
    ["--ignore-missing", "--stdin"],
    [...tagged, ...published.map((oid) => `^${oid}`)].join("\n"),
  );
}

async function countCommits(
  git: GitCommandRunner,
  directory: string,
  revisions: readonly string[],
  input = "",
) {
  const count = await runRepositoryGit(
    git,
    directory,
    ["rev-list", "--count", ...revisions],
    { input },
  );
  return Number.parseInt(count.trim(), 10);
}

async function listRemoteRefs(
  git: GitCommandRunner,
  directory: string,
  url: string,
  options: readonly string[],
) {
  let output: GitCommandOutput;
  try {
    output = await git.run({
      directory,
      arguments: ["ls-remote", ...options, "--", url],
    });
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    throw error.reason === "Timeout"
      ? pushError("Network", "The remote took too long to answer.")
      : processFailure(error);
  }
  if (output.exitCode !== 0) throw classifyPushFailure(output, "");
  return output.stdout;
}

async function addOrigin(
  git: GitCommandRunner,
  directory: string,
  url: string,
) {
  await listRemoteRefs(git, directory, url, ["--heads"]);
  await runRepositoryGit(git, directory, [
    "remote",
    "add",
    "--",
    "origin",
    url,
  ]);
}

async function requireRemoteTags(
  git: GitCommandRunner,
  directory: string,
  remote: string,
  tags: ReadonlyMap<string, TagObject>,
  failure: GitFailed,
) {
  const listed = await runRepositoryGit(
    git,
    directory,
    ["ls-remote", "--refs", remote, ...tags.keys()],
    { timeoutMilliseconds: pushTimeoutMilliseconds },
  );
  const arrived = new Map(
    listed
      .split("\n")
      .map((line) => line.split("\t"))
      .map(([oid, ref]) => [ref, oid]),
  );
  if ([...tags].some(([ref, { object }]) => arrived.get(ref) !== object))
    throw processFailure(failure);
}

function processFailure(failure: GitFailed) {
  return repositoryRejected(
    "GitFailed",
    `Git could not run the push (${failure.reason}).`,
  );
}

async function requireRemote(
  git: GitCommandRunner,
  directory: string,
  remote: string,
) {
  const remotes = await runRepositoryGit(git, directory, ["remote"]);
  if (!remotes.split("\n").includes(remote))
    throw pushError("RemoteMissing", `The remote "${remote}" does not exist.`);
}

async function requireDestination(
  git: GitCommandRunner,
  directory: string,
  { remote, branch }: PushDestination,
) {
  await Promise.all([
    requireRemote(git, directory, remote),
    runRepositoryGit(git, directory, [
      "check-ref-format",
      `refs/heads/${branch}`,
    ]).catch((error: unknown) => {
      if (!isGitFailed(error)) throw error;
      throw pushError(
        "InvalidBranch",
        `"${branch}" is not a valid branch name.`,
      );
    }),
  ]);
}

async function readBranchTip(
  git: GitCommandRunner,
  directory: string,
  branch: string,
) {
  const tip = await findBranchTip(git, directory, branch);
  if (tip !== undefined) return tip;
  throw pushError("InvalidBranch", `The branch "${branch}" does not exist.`);
}

async function findBranchTip(
  git: GitCommandRunner,
  directory: string,
  branch: string,
) {
  const tip = await runRepositoryGit(
    git,
    directory,
    ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`],
    { exitCodes: [0, 1, 128] },
  );
  return tip.trim() || undefined;
}

function sourceMoved(branch: string) {
  return pushError("SourceMoved", `"${branch}" changed after the review.`);
}

async function requireReviewedSource(
  git: GitCommandRunner,
  directory: string,
  branch: string,
  sameTip: boolean,
) {
  const head = await runRepositoryGit(git, directory, [
    "rev-parse",
    "--symbolic-full-name",
    "HEAD",
  ]);
  if (!sameTip || head.trim() !== `refs/heads/${branch}`)
    throw sourceMoved(branch);
}

async function runPush(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  destination: PushDestination,
  target: string,
) {
  const destinationRef = `refs/heads/${destination.branch}`;
  let output: GitCommandOutput;
  try {
    output = await git.run({
      directory,
      arguments: ["push", "--porcelain", "--progress", ...args],
      environment: { GIT_LFS_FORCE_PROGRESS: "1" },
      timeoutMilliseconds: pushTimeoutMilliseconds,
    });
  } catch (error) {
    if (currentRequest()?.signal.aborted) {
      await uninterruptible(() =>
        reconcileRemoteBranch(git, directory, destination),
      ).catch(() => undefined);
      throw error;
    }
    if (!isGitFailed(error)) throw error;
    if ((await reconcileRemoteBranch(git, directory, destination)) !== target)
      throw processFailure(error);
    return;
  }
  requirePushed(output, destinationRef);
}

function requirePushed(output: GitCommandOutput, destinationRef: string) {
  const status = pushRefStatus(output.stdout, destinationRef);
  if (output.exitCode !== 0 || status === undefined || status.flag === "!")
    throw classifyPushFailure(output, destinationRef);
}

export function repositoryPushFeature(
  dependencies: RepositoryDependencies,
): EnvironmentFeature {
  const { command, query } = repositoryRoutes(dependencies);
  return {
    routes: [
      query(RepositoryPushApi.remoteOnly, (input, git) =>
        readRemoteOnlyCommits(git, input),
      ),
      command(
        RepositoryPushApi.push,
        {
          name: "push",
          locks: ["remote"],
          duringOperation: "block",
        },
        (input, git) => pushRemoteBranch(git, input),
      ),
      command(
        RepositoryPushApi.verify,
        {
          name: "verify push",
          locks: ["remote", "refs"],
          duringOperation: "proceed",
        },
        async ({ worktreePath, destination, publish }, git) => {
          await requireDestination(git, worktreePath, destination);
          return reconcileRemoteBranch(git, worktreePath, destination, publish);
        },
      ),
      command(
        RepositoryPushApi.pushTags,
        {
          name: "push",
          locks: ["remote"],
          duringOperation: "proceed",
        },
        (input, git) => pushTagsToRemote(git, input),
      ),
      command(
        RepositoryPushApi.addRemote,
        {
          name: "add remote",
          locks: ["remote"],
          duringOperation: "proceed",
        },
        ({ worktreePath, url }, git) => addOrigin(git, worktreePath, url),
      ),
    ],
  };
}

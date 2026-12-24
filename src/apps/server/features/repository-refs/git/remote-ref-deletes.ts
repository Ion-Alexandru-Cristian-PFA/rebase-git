import {
  type RepositoryRejected,
  repositoryRejected,
} from "#contracts/git/git-failures.contract.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGitOutput,
} from "#server/adapters/local-git/git-commands.ts";

const pushedPerCommand = 100;
const pushCommand = { literalPathspecs: false, timeoutMilliseconds: 120_000 };

export interface RemoteRef<Source> {
  readonly ref: string;
  readonly target: string;
  readonly source: Source;
}

export interface RemoteRefDeletes<Source> {
  readonly deleted: readonly Source[];
  readonly failure?:
    | { readonly _tag: "RemoteMoved"; readonly source: Source }
    | RepositoryRejected;
}

interface PushedRef {
  readonly flag: string;
  readonly ref: string;
  readonly summary: string;
}

interface PushResult {
  readonly pushed: readonly PushedRef[];
  readonly stderr: string;
}

export async function deleteRemoteRefs<Source>(
  git: GitCommandRunner,
  directory: string,
  remote: string,
  refs: readonly RemoteRef<Source>[],
): Promise<RemoteRefDeletes<Source>> {
  const deleted: Source[] = [];
  for (let start = 0; start < refs.length; start += pushedPerCommand) {
    const pushed = await pushDeletes(
      git,
      directory,
      remote,
      refs.slice(start, start + pushedPerCommand),
    );
    deleted.push(...pushed.deleted);
    if (pushed.failure !== undefined)
      return { deleted, failure: pushed.failure };
  }
  return { deleted };
}

async function pushDeletes<Source>(
  git: GitCommandRunner,
  directory: string,
  remote: string,
  batch: readonly RemoteRef<Source>[],
): Promise<RemoteRefDeletes<Source>> {
  const leased = await pushDelete(git, directory, remote, batch, leaseTarget);
  if ("failure" in leased) return { deleted: [], failure: leased.failure };
  const stale = batch.filter(({ ref }) =>
    isStale(rejection(leased.pushed, ref)?.summary),
  );
  if (stale.length === 0) return pushedDeletes(remote, batch, leased);
  const absent = await pushDelete(git, directory, remote, stale, leaseAbsent);
  if ("failure" in absent) return { deleted: [], failure: absent.failure };
  return pushedDeletes(remote, batch, {
    pushed: [
      ...leased.pushed.filter(
        (pushed) => !stale.some(({ ref }) => ref === pushed.ref),
      ),
      ...absent.pushed,
    ],
    stderr: absent.stderr,
  });
}

async function pushDelete(
  git: GitCommandRunner,
  directory: string,
  remote: string,
  pending: readonly RemoteRef<unknown>[],
  lease: (ref: RemoteRef<unknown>) => string,
): Promise<PushResult | { readonly failure: RepositoryRejected }> {
  try {
    const { stderr, stdout } = await runRepositoryGitOutput(
      git,
      directory,
      [
        "push",
        "--porcelain",
        ...pending.map(
          (target) => `--force-with-lease=${target.ref}:${lease(target)}`,
        ),
        remote,
        "--delete",
        ...pending.map(({ ref }) => ref),
      ],
      { ...pushCommand, exitCodes: [0, 1] },
    );
    return { pushed: pushedRefs(stdout), stderr };
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    return { failure: repositoryRejected("GitFailed", error.detail) };
  }
}

function pushedRefs(stdout: string): readonly PushedRef[] {
  return stdout.split("\n").flatMap((line) => {
    const [flag = "", refs, summary = ""] = line.split("\t");
    return refs === undefined
      ? []
      : [{ flag, ref: refs.slice(refs.lastIndexOf(":") + 1), summary }];
  });
}

function pushedDeletes<Source>(
  remote: string,
  batch: readonly RemoteRef<Source>[],
  { pushed, stderr }: PushResult,
): RemoteRefDeletes<Source> {
  const isDeleted = ({ ref }: RemoteRef<Source>) =>
    pushed.some((result) => result.ref === ref) &&
    rejection(pushed, ref) === undefined;
  const deleted = batch.filter(isDeleted).map(({ source }) => source);
  const rejected = batch.find((target) => !isDeleted(target));
  if (rejected === undefined) return { deleted };
  const name = `${remote}/${rejected.ref.replace(/^refs\/[^/]+\//, "")}`;
  const summary = rejection(pushed, rejected.ref)?.summary;
  return {
    deleted,
    failure: /\((?:stale info|fetch first)\)$/.test(summary ?? "")
      ? { _tag: "RemoteMoved", source: rejected.source }
      : repositoryRejected(
          "GitFailed",
          summary === undefined ? stderr.trim() || name : `${name}: ${summary}`,
        ),
  };
}

function rejection(pushed: readonly PushedRef[], target: string) {
  return pushed.find(({ flag, ref }) => ref === target && flag !== "-");
}

function leaseTarget({ target }: RemoteRef<unknown>) {
  return target;
}

function leaseAbsent() {
  return "";
}

function isStale(summary: string | undefined) {
  return summary?.endsWith("(stale info)") === true;
}

import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type { RepositoryOperation } from "#contracts/repository-operations/repository-operations.contract.ts";
import { currentRequest } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
} from "#server/adapters/local-git/git-commands.ts";
import {
  dropAmendRecord,
  requireNothingTaken,
} from "#server/repository/amend-record.ts";
import type { WorktreeLocations } from "#server/repository/repository-access.ts";
import {
  type GitDirectories,
  type OperationGate,
  readOperationGate,
  readRepositoryOperation,
} from "#server/repository/repository-operation.ts";

export interface RepositoryWritePolicy {
  readonly name: string;
  readonly locks: readonly ("remote" | "refs" | "worktree")[];
  readonly duringOperation:
    | "proceed"
    | "block"
    | { readonly allowWhen: (operation: OperationGate) => boolean };
  readonly duringAmend?: "proceed" | "block" | "end";
}

export const atRebaseEditStop: RepositoryWritePolicy["duringOperation"] = {
  allowWhen: (operation) =>
    operation.kind === "rebase" && operation.phase === "edit",
};

export function withRemoteLock(
  policy: RepositoryWritePolicy,
  needed: boolean,
): RepositoryWritePolicy {
  return needed ? { ...policy, locks: [...policy.locks, "remote"] } : policy;
}

export interface RepositoryCoordination {
  readonly run: <Value>(
    directory: string,
    policy: RepositoryWritePolicy,
    operation: () => Promise<Value>,
  ) => Promise<Value>;
  readonly operation: (directory: string) => Promise<RepositoryOperation>;
}

export function createRepositoryCoordination(
  git: GitCommandRunner,
  locations: WorktreeLocations,
): RepositoryCoordination {
  const withLock = createKeyedLock();
  const directories = (directory: string) =>
    locations.read(directory).catch((error: unknown) => {
      throw isGitFailed(error)
        ? repositoryRejected("GitFailed", error.detail)
        : error;
    });
  const forgetOnError = async <Value>(
    directory: string,
    operation: () => Promise<Value>,
  ) => {
    try {
      return await operation();
    } catch (error) {
      locations.forget(directory);
      throw error;
    }
  };
  return {
    run: (directory, policy, operation) =>
      forgetOnError(directory, async () => {
        const paths = await directories(directory);
        const guarded = async () => {
          await requireCompatibleWrite(git, directory, paths, policy);
          if (
            policy.locks.includes("worktree") &&
            (policy.duringAmend ?? "block") === "block"
          )
            await requireNothingTaken(git, directory, paths.gitDirectory);
          const value = await operation();
          if (policy.duringAmend === "end")
            await dropAmendRecord(paths.gitDirectory).catch(() => undefined);
          return value;
        };
        const inWorktree = policy.locks.includes("worktree")
          ? () => withLock(`worktree:${paths.gitDirectory}`, guarded)
          : guarded;
        const inRefs = policy.locks.includes("refs")
          ? () => withLock(`refs:${paths.commonDirectory}`, inWorktree)
          : inWorktree;
        return policy.locks.includes("remote")
          ? withLock(`remote:${paths.commonDirectory}`, inRefs)
          : inRefs();
      }),
    operation: (directory) =>
      forgetOnError(directory, async () =>
        readRepositoryOperation(git, directory, await directories(directory)),
      ),
  };
}

function createKeyedLock() {
  const tails = new Map<string, Promise<void>>();
  return async <Value>(key: string, operation: () => Promise<Value>) => {
    const previous = tails.get(key) ?? Promise.resolve();
    let release = () => {};
    const tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = previous.then(() => tail);
    tails.set(key, queued);
    void queued.then(() => {
      if (tails.get(key) === queued) tails.delete(key);
    });
    try {
      await untilAborted(previous, currentRequest()?.signal);
      return await operation();
    } finally {
      release();
    }
  };
}

function untilAborted(waiting: Promise<void>, signal: AbortSignal | undefined) {
  if (signal === undefined) return waiting;
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void waiting.then(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    });
  });
}

async function requireCompatibleWrite(
  git: GitCommandRunner,
  directory: string,
  paths: GitDirectories,
  { name, duringOperation }: RepositoryWritePolicy,
) {
  if (duringOperation === "proceed") return;
  const state = await readOperationGate(git, directory, paths);
  if (state.lock !== null)
    throw repositoryRejected("Busy", `Git lock exists: ${state.lock}.`);
  if (
    state.kind === "idle" ||
    (duringOperation !== "block" && duringOperation.allowWhen(state))
  )
    return;
  throw repositoryRejected(
    "Incompatible",
    `Cannot ${name} while ${state.kind === "unknown" ? "an unrecognized Git operation is" : `${state.kind} is`} in progress.`,
  );
}

import { writeFile } from "node:fs/promises";
import {
  RepositoryRejected,
  repositoryRejected,
} from "#contracts/git/git-failures.contract.ts";
import {
  type ExecuteOperation,
  type OperationExecuted,
  type RepositoryOperation,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { EnvironmentFeature } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type RepositoryDependencies,
  repositoryRoutes,
  uninterruptible,
} from "#server/adapters/environment-transport/environment-routes.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  movedFrom,
  undoMove,
} from "#server/features/repository-operations/moved-head.ts";
import {
  autostashConflict,
  operationError,
  readParents,
  requireLanded,
  runChange,
} from "#server/features/repository-operations/operation-outcome.ts";
import {
  continueStagedSequence,
  gitPaths,
  readPausedSequence,
} from "#server/features/repository-operations/staged-sequence.ts";
import { startOperation } from "#server/features/repository-operations/start-operation.ts";
import {
  filesOfCommits,
  filesOfReset,
  requireUntrackedFilesKept,
} from "#server/features/repository-operations/untracked-files.ts";
import type { RepositoryChangePublisher } from "#server/features/repository-refs/repository-change-publisher.ts";
import {
  atRebaseEditStop,
  type RepositoryCoordination,
} from "#server/repository/repository-coordination.ts";

export function repositoryOperationsFeature(
  dependencies: RepositoryDependencies & {
    readonly changes: RepositoryChangePublisher;
  },
): EnvironmentFeature {
  const { command, query, repository } = repositoryRoutes(dependencies);
  const { access, coordination, changes } = dependencies;
  const api = RepositoryOperationsApi;
  return {
    routes: [
      repository(api.paused, async ({ repositoryId }, entry) => {
        const paused = [];
        for (const { path, missing } of await access.worktrees(entry.path)) {
          if (missing) continue;
          try {
            await access.requireWorktree({ repositoryId, worktreePath: path });
            const { kind, unresolvedPaths } =
              await coordination.operation(path);
            if (kind !== "idle")
              paused.push({
                worktreePath: path,
                kind,
                conflicts: unresolvedPaths.length,
              });
          } catch (error) {
            if (!RepositoryRejected.safeParse(error).success) throw error;
          }
        }
        if (paused.length) await changes.watch(entry);
        return paused;
      }),
      query(api.read, (input) => coordination.operation(input.worktreePath)),
      command(
        api.execute,
        ({ action }) => ({
          name: "recover",
          locks: ["refs", "worktree"],
          duringOperation: "proceed",
          duringAmend: action === "continue" ? "block" : "end",
        }),
        (input, git) =>
          uninterruptible(() =>
            recoverRepositoryOperation(git, coordination, input),
          ),
      ),
      command(
        api.start,
        (input) => ({
          name: input.operation._tag.toLowerCase(),
          locks:
            input.operation._tag === "Merge" &&
            input.operation.source.ref !== null
              ? ["remote", "refs", "worktree"]
              : ["refs", "worktree"],
          duringOperation: "block",
        }),
        (input, git) => startOperation(git, coordination, input),
      ),
      command(
        api.undo,
        {
          name: "undo",
          locks: ["refs", "worktree"],
          duringOperation: atRebaseEditStop,
        },
        (input, git) => undoMove(git, input),
      ),
    ],
  };
}

async function recoverRepositoryOperation(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  command: ExecuteOperation,
): Promise<OperationExecuted> {
  const state = await coordination.operation(command.worktreePath);
  validateRecoveryAction(state, command);
  if (command.action !== "continue")
    await requireUntrackedFilesKept(
      git,
      command.worktreePath,
      await filesOfReset(
        git,
        command.worktreePath,
        command.action === "abort" ? state.origin : null,
      ),
    );
  if (
    command.action !== "abort" &&
    (state.kind === "cherry-pick" ||
      state.kind === "revert" ||
      state.kind === "rebase")
  ) {
    const { worktreePath: directory } = command;
    const paused = await readPausedSequence(git, directory, state.kind);
    await requireUntrackedFilesKept(
      git,
      directory,
      await filesOfCommits(git, directory, {
        commits: await readParents(git, directory, paused.remaining),
        mainline: paused.mainline,
        direction: state.kind === "revert" ? "revert" : "apply",
      }),
    );
    if (
      state.kind !== "rebase" &&
      command.action === "continue" &&
      paused.staged
    ) {
      await continueStagedSequence(git, directory, state.kind, paused);
      return await coordination.operation(directory);
    }
  }
  const message =
    command.action === "continue" && state.message !== null
      ? command.message
      : undefined;
  if (message !== undefined)
    await replaceMessage(git, command.worktreePath, state.kind, message);
  const exit = await runChange(git, {
    directory: command.worktreePath,
    globalArguments: /^#/m.test(message ?? "")
      ? ["-c", "core.commentChar=auto"]
      : [],
    arguments:
      state.kind === "squash"
        ? ["reset", "--merge"]
        : [state.kind, `--${command.action}`],
  });
  const operation = await coordination.operation(command.worktreePath);
  if (command.action !== "abort" && advancedToStop(state, operation))
    return operation;
  await requireLanded(
    exit,
    async () =>
      operation.kind === "idle" ||
      (command.action !== "abort" && advanced(state, operation)),
  );
  if (operation.kind !== "idle") return operation;
  if (autostashConflict(exit) !== undefined)
    return { ...operation, stashKept: true };
  return command.action === "abort" || state.origin === null
    ? operation
    : {
        ...operation,
        ...(await movedFrom(git, command.worktreePath, state.origin)),
      };
}

async function replaceMessage(
  git: GitCommandRunner,
  directory: string,
  kind: RepositoryOperation["kind"],
  message: string,
) {
  const files = await gitPaths(git, directory, [
    "MERGE_MSG",
    ...(kind === "rebase" ? ["rebase-merge/message"] : []),
  ]);
  await Promise.all(files.map((file) => writeFile(file, `${message}\n`)));
}

function advancedToStop(
  previous: RepositoryOperation,
  current: RepositoryOperation,
) {
  return (
    (current.phase === "conflicts" || current.phase === "empty") &&
    advanced(previous, current)
  );
}

function advanced(previous: RepositoryOperation, current: RepositoryOperation) {
  return (
    current.kind === previous.kind &&
    ((current.commit !== null && current.commit !== previous.commit) ||
      (current.progress !== null &&
        previous.progress !== null &&
        current.progress.current > previous.progress.current))
  );
}

function validateRecoveryAction(
  state: RepositoryOperation,
  command: ExecuteOperation,
) {
  if (state.revision !== command.revision)
    throw operationError(
      "Stale",
      "Git state changed. Review the refreshed operation before trying again.",
    );
  const action = state.actions.find(
    (candidate) => candidate.action === command.action,
  );
  if (action?.enabled) return;
  const detail =
    action?.reason ?? "This action is not supported by the current Git state.";
  throw state.lock
    ? repositoryRejected("Busy", detail)
    : operationError("Incompatible", detail);
}

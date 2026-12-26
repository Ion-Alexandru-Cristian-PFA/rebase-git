import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type ChangesMutated,
  type ChangesScope,
  type ChangesWritten,
  type CommitChanges,
  changesFailed,
  type IgnorePaths,
  type LeaveAmend,
  type MutateChanges,
  type ReadChangeDiff,
  type RepositoryChanges,
  RepositoryChangesApi,
  type UndoDiscard,
  type ViewedChange,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import {
  currentRequest,
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import {
  mapConcurrently,
  removeEmptyFolders,
  worktreeIdentities,
} from "#server/features/repository-changes/git/change-files.ts";
import { withChangeIndex } from "#server/features/repository-changes/git/change-index.ts";
import {
  putBack,
  restoreDiscarded,
  snapshotChanges,
} from "#server/features/repository-changes/git/discard-snapshot.ts";
import {
  ignorePaths,
  readIgnoreRule,
} from "#server/features/repository-changes/git/ignore-paths.ts";
import { planChanges } from "#server/features/repository-changes/git/mutate-changes.ts";
import { readChangeDiff } from "#server/features/repository-changes/git/read-change-diff.ts";
import {
  readChanges,
  readComparisonBase,
} from "#server/features/repository-changes/git/read-changes.ts";
import {
  putBackTaken,
  trackTaken,
} from "#server/features/repository-changes/git/taken-from-commit.ts";
import { acquireWorktreeEdits } from "#server/features/repository-changes/worktree-edits.ts";
import type { GitLfs } from "#server/features/repository-lfs/git-lfs.ts";
import { dropAmendRecord } from "#server/repository/amend-record.ts";
import { readHead } from "#server/repository/read-head.ts";
import { atRebaseEditStop } from "#server/repository/repository-coordination.ts";

export async function readRepositoryChanges(
  scope: ChangesScope,
  git: GitCommandRunner,
) {
  return (await readChanges(git, scope)).snapshot;
}

export async function readRepositoryChangeDiff(
  command: ReadChangeDiff,
  git: GitCommandRunner,
) {
  return readChangeDiff(git, command, readComparisonBase(git, command));
}

export async function mutateRepositoryChanges(
  command: MutateChanges,
  git: GitCommandRunner,
  lfs: GitLfs,
) {
  const discarded = await applyChanges(
    command,
    git,
    lfs,
    command.action === "discard",
  );
  const written = await readWritten(git, command, command.viewed);
  return { ...written, discarded } satisfies ChangesMutated;
}

export async function applyChanges(
  command: MutateChanges,
  git: GitCommandRunner,
  lfs: GitLfs,
  undoable: boolean,
) {
  const directory = command.worktreePath;
  let recover = async () => {};
  let forget = async () => {};
  const mutate = async (indexFile: string) => {
    const current = await verifyChanges(git, command);
    const unchanged = () => verifyChangedFiles(directory, current.files);
    const { touched, intentToAdd, apply } = await planChanges(
      git,
      { indexFile },
      command,
      current,
      await lfs.installed(),
    );
    const recordTaken = await trackTaken(
      git,
      command,
      indexFile,
      current,
      touched,
    );
    if (!undoable) {
      await apply(unchanged);
      if (command.action !== "discard") await unchanged();
      ({ forget } = await recordTaken());
      return null;
    }
    if (command.section === "unstaged")
      await requireDiscardable(directory, touched);
    const capture = () =>
      snapshotChanges(git, directory, indexFile, {
        paths: touched,
        conflicted: conflictedPaths(current.snapshot),
      });
    const before = await capture();
    await apply(async () => {
      await unchanged();
      recover = async () => {
        for (const path of touched) await removeEmptyFolders(directory, path);
        await putBack(git, directory, before, capture);
      };
    });
    const after = await capture();
    const taken = await recordTaken();
    forget = taken.forget;
    return {
      checkout: current.snapshot.checkout,
      before,
      after,
      intentToAdd,
      left: taken.left,
    };
  };
  const discarded = await withChangeIndex(git, directory, mutate, () =>
    recover(),
  );
  await forget();
  return discarded;
}

export async function requireDiscardable(
  directory: string,
  paths: readonly string[],
) {
  const nested = await mapConcurrently(paths, (path) =>
    lstat(join(directory, path)).then(
      (info) => info.isDirectory(),
      () => false,
    ),
  );
  if (paths.length > 0 && nested.every(Boolean))
    throw changesFailed(
      "Unsupported",
      `${paths[0]} is another repository. Handle its changes there.`,
    );
}

export async function undoRepositoryDiscard(
  command: UndoDiscard,
  git: GitCommandRunner,
) {
  const forget = await withChangeIndex(git, command.worktreePath, (indexFile) =>
    restoreDiscarded(git, indexFile, command),
  );
  await forget();
  return readWritten(git, command, command.viewed);
}

export async function leaveRepositoryAmend(
  command: LeaveAmend,
  git: GitCommandRunner,
) {
  const forget = await withChangeIndex(
    git,
    command.worktreePath,
    async (indexFile) => {
      await verifyChanges(git, { ...command, amend: true });
      return putBackTaken(git, command.worktreePath, indexFile);
    },
  );
  await forget();
  return readWritten(git, { ...command, amend: false }, command.viewed);
}

export async function ignoreRepositoryPaths(
  command: IgnorePaths,
  git: GitCommandRunner,
) {
  await withChangeIndex(git, command.worktreePath, (indexFile) =>
    ignorePaths(git, { indexFile }, command),
  );
  return readWritten(git, command, command.viewed);
}

export async function commitRepositoryChanges(
  command: CommitChanges,
  git: GitCommandRunner,
  lfs: GitLfs,
) {
  const signal = currentRequest()?.signal;
  const forget = await withChangeIndex(
    git,
    command.worktreePath,
    async (indexFile) => {
      const current = await verifyChanges(git, command);
      requireCommittable(command, current.snapshot);
      if (!command.amend && current.snapshot.staged.length === 0)
        await stageEverything(
          git,
          indexFile,
          command,
          current,
          await lfs.installed(),
        );
      try {
        await runRepositoryGit(
          git,
          command.worktreePath,
          [
            "commit",
            ...(command.amend ? ["--amend", "--allow-empty"] : []),
            "--file=-",
          ],
          {
            globalArguments: ["-c", "user.useConfigOnly=true"],
            indexFile,
            input: command.message,
            timeoutMilliseconds: worktreeTimeoutMilliseconds,
            ...(signal === undefined ? {} : { signal }),
          },
        );
      } catch (error) {
        const head = await readHead(git, command.worktreePath);
        if (!signal?.aborted || head === current.snapshot.head) throw error;
      }
      return () => dropAmendRecord(dirname(indexFile));
    },
  );
  if (command.amend) await forget().catch(() => undefined);
  return readWritten(git, { ...command, amend: false }, command.viewed);
}

async function stageEverything(
  git: GitCommandRunner,
  indexFile: string,
  command: CommitChanges,
  current: Awaited<ReturnType<typeof verifyChanges>>,
  lfsInstalled: boolean,
) {
  const unchanged = () =>
    verifyChangedFiles(command.worktreePath, current.files);
  const { apply } = await planChanges(
    git,
    { indexFile },
    {
      repositoryId: command.repositoryId,
      worktreePath: command.worktreePath,
      amend: false,
      revision: command.revision,
      action: "stage",
      section: "unstaged",
      selection: { _tag: "All" },
    },
    current,
    lfsInstalled,
  );
  await apply(unchanged);
  await unchanged();
}

function requireCommittable(
  command: CommitChanges,
  snapshot: RepositoryChanges,
) {
  if (!command.message.trim())
    throw changesFailed("Unsupported", "Write a commit message first.");
  if (!command.amend && snapshot.staged.length + snapshot.unstaged.length === 0)
    throw changesFailed("Unsupported", "There is nothing to commit.");
  if (
    [...snapshot.unstaged, ...snapshot.staged].some(
      (file) => file.status === "U",
    )
  )
    throw changesFailed(
      "Conflict",
      "Resolve all merge conflicts before committing.",
    );
}

async function readWritten(
  git: GitCommandRunner,
  scope: ChangesScope,
  viewed: ViewedChange | undefined,
) {
  const { snapshot, base } = await readChanges(git, scope);
  const file =
    viewed &&
    snapshot[viewed.section].find((file) => file.path === viewed.path);
  const diff =
    viewed && file
      ? await readChangeDiff(
          git,
          {
            repositoryId: scope.repositoryId,
            worktreePath: scope.worktreePath,
            amend: scope.amend,
            ...viewed,
            previousPath: file.previousPath,
          },
          base,
        ).catch((error) => {
          if (error instanceof Error) throw error;
          return null;
        })
      : null;
  return { changes: snapshot, diff } satisfies ChangesWritten;
}

function conflictedPaths(snapshot: RepositoryChanges) {
  return [
    ...new Set(
      [...snapshot.unstaged, ...snapshot.staged]
        .filter((file) => file.status === "U")
        .map((file) => file.path),
    ),
  ];
}

async function verifyChanges(
  git: GitCommandRunner,
  scope: ChangesScope & { readonly revision: string },
) {
  const current = await readChanges(git, scope);
  if (current.snapshot.revision !== scope.revision) throw staleChanges();
  return current;
}

export async function verifyChangedFiles(
  directory: string,
  files: {
    readonly paths: readonly string[];
    readonly identities: readonly string[];
  },
) {
  const identities = await worktreeIdentities(directory, files.paths);
  if (
    !identities.every((identity, index) => identity === files.identities[index])
  )
    throw staleChanges();
}

function staleChanges() {
  return changesFailed(
    "Stale",
    "The repository changed. Review the refreshed changes and try again.",
  );
}

export function acquireRepositoryChangesFeature(
  dependencies: RepositoryDependencies & {
    readonly events: EnvironmentEventPublisher;
  },
) {
  const { command, query } = repositoryRoutes(dependencies);
  const api = RepositoryChangesApi;
  const edits = acquireWorktreeEdits(dependencies.git, dependencies.events);
  const feature: EnvironmentFeature = {
    routes: [
      query(api.read, (scope, git) =>
        edits.duringRead(scope, () => readRepositoryChanges(scope, git)),
      ),
      query(api.diff, readRepositoryChangeDiff),
      query(api.ignoreRule, (input, git) => readIgnoreRule(git, input)),
      command(
        api.mutate,
        (input) => ({
          name: input.action,
          locks: ["worktree"],
          duringOperation:
            input.action === "discard"
              ? "block"
              : input.amend && input.section === "staged"
                ? atRebaseEditStop
                : { allowWhen: (operation) => operation.kind !== "unknown" },
          duringAmend: "proceed",
        }),
        (input, git) => mutateRepositoryChanges(input, git, dependencies.lfs),
      ),
      command(
        api.undoDiscard,
        () => ({
          name: "undo the discard",
          locks: ["worktree"],
          duringOperation: "block",
          duringAmend: "proceed",
        }),
        undoRepositoryDiscard,
      ),
      command(
        api.leaveAmend,
        () => ({
          name: "leave Amend",
          locks: ["worktree"],
          duringOperation: {
            allowWhen: (operation) => operation.kind !== "unknown",
          },
          duringAmend: "proceed",
        }),
        leaveRepositoryAmend,
      ),
      command(
        api.ignore,
        () => ({
          name: "ignore",
          locks: ["worktree"],
          duringOperation: {
            allowWhen: (operation) => operation.kind !== "unknown",
          },
          duringAmend: "proceed",
        }),
        ignoreRepositoryPaths,
      ),
      command(
        api.commit,
        (input) => ({
          name: input.amend ? "amend" : "commit",
          locks: ["refs", "worktree"],
          duringOperation: atRebaseEditStop,
          duringAmend: input.amend ? "proceed" : "block",
        }),
        (input, git) => commitRepositoryChanges(input, git, dependencies.lfs),
      ),
    ],
  };
  return { feature, close: edits.close };
}

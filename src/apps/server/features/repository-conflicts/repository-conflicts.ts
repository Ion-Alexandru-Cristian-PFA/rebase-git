import { writeFile } from "node:fs/promises";
import {
  type ChooseConflict,
  type ChooseRename,
  type EditConflict,
  RepositoryConflictsApi,
  type RestoreConflict,
  type StageConflict,
  type WholeFileChoice,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import {
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
  uninterruptible,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { safeChangePath } from "#server/features/repository-changes/git/change-files.ts";
import {
  type ConflictSnapshot,
  conflictFailed,
  gitlink,
  readConflictImages,
  readUnmergedEntries,
  requireConflict,
  requireConflicts,
  specialModes,
} from "#server/features/repository-conflicts/git/conflict-files.ts";
import {
  chooseRename,
  findRenames,
} from "#server/features/repository-conflicts/git/conflict-renames.ts";
import { replaceLines } from "#server/features/repository-conflicts/git/conflict-text.ts";
import { readConflictDocument } from "#server/features/repository-conflicts/git/read-conflict-document.ts";
import {
  readConflictList,
  readConflictOrigin,
} from "#server/features/repository-conflicts/git/read-conflict-list.ts";
import {
  readResolvedConflicts,
  restoreConflict,
} from "#server/features/repository-conflicts/git/restore-conflict.ts";
import type {
  RepositoryCoordination,
  RepositoryWritePolicy,
} from "#server/repository/repository-coordination.ts";

async function editConflict(git: GitCommandRunner, input: EditConflict) {
  const snapshot = await requireConflict(
    git,
    input.worktreePath,
    input.path,
    input.revision,
  );
  if (specialModes.has(snapshot.worktree.mode))
    throw conflictFailed(
      "Unsupported",
      "Links and submodules can only be resolved as a whole file.",
    );
  const content =
    snapshot.worktree.identity === "missing"
      ? Buffer.alloc(0)
      : snapshot.text?.content;
  if (content === undefined)
    throw conflictFailed(
      "Unsupported",
      "The working file is not text. Resolve it as a whole file.",
    );
  const edited = replaceLines(content, input.line, input.count, input.text);
  if (edited === null)
    throw conflictFailed(
      "Stale",
      "The file changed since it was loaded. Review the refreshed conflict.",
    );
  const target = await safeChangePath(input.worktreePath, input.path);
  await changeIo(() => writeFile(target, edited));
  const start = input.line - 1;
  return readConflictDocument(git, input, {
    start,
    end: start + input.text.split("\n").length - 2,
  });
}

async function chooseWholeFiles(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  { worktreePath, files, choice }: ChooseConflict,
) {
  const snapshots = await requireConflicts(git, worktreePath, files);
  if (snapshots.some(({ file }) => !file.choices.includes(choice)))
    throw conflictFailed(
      "Unsupported",
      "This choice is not available for this conflict.",
    );
  await writeChoice(git, worktreePath, choice, snapshots);
  return readConflictList(git, coordination, worktreePath);
}

async function stageConflict(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  input: StageConflict,
) {
  const snapshot = await requireConflict(
    git,
    input.worktreePath,
    input.path,
    input.revision,
  );
  const open = snapshot.file.openRegions;
  if (open > 0 && !input.allowMarkers)
    throw conflictFailed(
      "Markers",
      `${open} conflict ${open === 1 ? "block remains" : "blocks remain"} in this file.`,
    );
  await runRepositoryGit(git, input.worktreePath, ["add", "--", input.path]);
  return readConflictList(git, coordination, input.worktreePath);
}

async function chooseRenamedPath(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  input: ChooseRename,
) {
  const directory = input.worktreePath;
  const { trees } = await readConflictOrigin(git, coordination, directory);
  const unmerged = await readUnmergedEntries(git, directory);
  const rename = (await findRenames(git, directory, unmerged, trees)).find(
    ({ from }) => from === input.path,
  );
  if (rename === undefined || trees.incoming === null)
    throw conflictFailed("Missing", "This file is no longer in conflict.");
  await chooseRename(git, input, rename, trees.incoming);
  return readConflictList(git, coordination, directory);
}

async function restoreResolved(
  git: GitCommandRunner,
  coordination: RepositoryCoordination,
  input: RestoreConflict,
) {
  const directory = input.worktreePath;
  const { operation, trees } = await readConflictOrigin(
    git,
    coordination,
    directory,
  );
  await restoreConflict(
    git,
    input,
    await readResolvedConflicts(git, directory, operation, trees),
  );
  return readConflictList(git, coordination, directory);
}

async function writeChoice(
  git: GitCommandRunner,
  directory: string,
  choice: WholeFileChoice,
  snapshots: readonly ConflictSnapshot[],
) {
  const run = async (args: readonly string[], paths: readonly string[]) => {
    if (paths.length > 0)
      await runRepositoryGit(
        git,
        directory,
        [...args, "--pathspec-from-file=-", "--pathspec-file-nul"],
        { input: paths.map((path) => `${path}\0`).join("") },
      );
  };
  if (choice === "delete")
    return run(
      ["rm", "--quiet"],
      snapshots.map(({ file }) => file.path),
    );
  const files: string[] = [];
  for (const { file, stages } of snapshots) {
    const chosen = stages.find(({ side }) => side === choice);
    if (chosen?.mode === gitlink)
      await runRepositoryGit(git, directory, [
        "update-index",
        "--cacheinfo",
        `${gitlink},${chosen.oid},${file.path}`,
      ]);
    else files.push(file.path);
  }
  await run(["checkout", choice === "current" ? "--ours" : "--theirs"], files);
  await run(["add"], files);
}

const resolve: RepositoryWritePolicy = {
  name: "resolve",
  locks: ["worktree"],
  duringOperation: {
    allowWhen: (operation) =>
      operation.phase === "conflicts" || operation.phase === "ready",
  },
  duringAmend: "proceed",
};

const restore: RepositoryWritePolicy = {
  ...resolve,
  name: "restore",
  duringOperation: {
    allowWhen: ({ phase }) =>
      phase === "conflicts" || phase === "ready" || phase === "empty",
  },
};

export function repositoryConflictsFeature(
  dependencies: RepositoryDependencies,
): EnvironmentFeature {
  const { command, query } = repositoryRoutes(dependencies);
  const { coordination } = dependencies;
  const api = RepositoryConflictsApi;
  return {
    routes: [
      query(api.list, (input, git) =>
        readConflictList(git, coordination, input.worktreePath),
      ),
      query(api.document, (input, git) => readConflictDocument(git, input)),
      query(api.images, (input, git) =>
        readConflictImages(git, input.worktreePath, input.path),
      ),
      command(api.edit, resolve, (input, git) => editConflict(git, input)),
      command(api.choose, resolve, (input, git) =>
        uninterruptible(() => chooseWholeFiles(git, coordination, input)),
      ),
      command(api.chooseRename, resolve, (input, git) =>
        uninterruptible(() => chooseRenamedPath(git, coordination, input)),
      ),
      command(api.restore, restore, (input, git) =>
        uninterruptible(() => restoreResolved(git, coordination, input)),
      ),
      command(api.stage, resolve, (input, git) =>
        stageConflict(git, coordination, input),
      ),
    ],
  };
}

import { lstat, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  PreviewRestore,
  RestoreFiles,
  RestoreOverwrites,
} from "#contracts/commit-inspection/commit-inspection.contract.ts";
import {
  changesFailed,
  type DiscardedChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  fullListing,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { hiddenFiles } from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  argumentGroups,
  removeEmptyFolders,
  safeChangePath,
  safeChangePaths,
  worktreeIdentities,
} from "#server/features/repository-changes/git/change-files.ts";
import { withChangeIndex } from "#server/features/repository-changes/git/change-index.ts";
import {
  putBack,
  snapshotChanges,
} from "#server/features/repository-changes/git/discard-snapshot.ts";
import {
  readWorktreeFile,
  withGitMode,
} from "#server/features/repository-changes/git/read-change-diff.ts";
import { readRefTarget } from "#server/features/repository-refs/git/ref-git.ts";
import { buildChangeDiff } from "#server/repository/comparison/build-change-diff.ts";
import { fingerprint } from "#server/repository/comparison/fingerprint.ts";
import { objectFile } from "#server/repository/comparison/read-object-file.ts";
import { readCheckout } from "#server/repository/read-head.ts";

const listedOverwrites = 20;

export async function previewRestore(
  git: GitCommandRunner,
  command: PreviewRestore,
) {
  await safeChangePath(command.worktreePath, command.path);
  const source = await restoreSource(git, command);
  const [current, restored] = await Promise.all([
    readWorktreeFile(git, command.worktreePath, command.path),
    objectFile(git, command.worktreePath, command.path, { tree: source }),
  ]);
  return buildChangeDiff(
    command.path,
    source,
    await withGitMode(git, command.worktreePath, current, restored),
    restored,
    { whole: command.whole, ignoreWhitespace: command.ignoreWhitespace },
  );
}

export async function restoreFiles(
  git: GitCommandRunner,
  command: RestoreFiles,
): Promise<DiscardedChanges | null> {
  const directory = command.worktreePath;
  const paths = [...new Set(command.paths)];
  const targets = await safeChangePaths(directory, paths);
  const source = await restoreSource(git, command);
  const checkout = await readCheckout(git, directory);
  let recover = async () => {};
  return withChangeIndex(
    git,
    directory,
    async (indexFile) => {
      const touched = [
        ...paths,
        ...(await changeIo(() => blockingAncestors(directory, paths))),
      ];
      const conflicted = await unmergedPaths(git, directory);
      const capture = () =>
        snapshotChanges(git, directory, indexFile, {
          paths: touched,
          conflicted,
        });
      const before = await capture();
      const write = await planFiles(git, directory, source, paths, targets);
      await requireOverwriteConfirmed(
        git,
        directory,
        touched,
        command.overwrite,
      );
      recover = async () => {
        for (const path of paths) await removeEmptyFolders(directory, path);
        await putBack(git, directory, before, capture);
      };
      await write(indexFile);
      const after = await capture();
      return before.worktree === after.worktree
        ? null
        : { checkout, before, after, intentToAdd: [], left: [] };
    },
    () => recover(),
  );
}

async function planFiles(
  git: GitCommandRunner,
  directory: string,
  source: string,
  paths: readonly string[],
  targets: readonly string[],
) {
  const present = await sourcePaths(git, directory, source, paths);
  const removed = targets.filter(
    (_, index) => !present.has(paths[index] ?? ""),
  );
  const folders = await changeIo(() =>
    Promise.all(targets.map((target) => isFolder(target))),
  );
  const folder = paths.find(
    (path, index) => folders[index] && present.get(path) !== "commit",
  );
  if (folder !== undefined)
    throw changesFailed(
      "Unsupported",
      `${folder} is a folder in the working tree. Move it before restoring.`,
    );
  const restored = paths.filter((path) => present.has(path));
  return async (indexFile: string) => {
    await changeIo(() => Promise.all(removed.map(removeFile)));
    if (restored.length === 0) return;
    await runRepositoryGit(
      git,
      directory,
      [
        "restore",
        `--source=${source}`,
        "--worktree",
        "--no-recurse-submodules",
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
      ],
      {
        indexFile,
        input: `${restored.join("\0")}\0`,
        timeoutMilliseconds: 120_000,
      },
    );
  };
}

async function unmergedPaths(git: GitCommandRunner, directory: string) {
  const listed = await runRepositoryGit(
    git,
    directory,
    ["ls-files", "--unmerged", "-z"],
    fullListing,
  );
  return [
    ...new Set(
      listed
        .split("\0")
        .filter(Boolean)
        .map((record) => record.slice(record.indexOf("\t") + 1)),
    ),
  ];
}

async function restoreSource(
  git: GitCommandRunner,
  command: Pick<RestoreFiles, "worktreePath" | "oid" | "parentOid" | "source">,
) {
  const revision =
    command.source === "commit"
      ? command.oid
      : (command.parentOid ?? `${command.oid}^1`);
  const source = await readRefTarget(
    git,
    command.worktreePath,
    `${revision}^{commit}`,
  );
  if (source !== undefined) return source;
  throw command.source === "parent"
    ? changesFailed("Unsupported", "This commit has no parent.")
    : changesFailed("Stale", "That commit no longer exists.");
}

async function requireOverwriteConfirmed(
  git: GitCommandRunner,
  directory: string,
  checked: readonly string[],
  overwrite: string | undefined,
) {
  const statuses: string[][] = [];
  const marked: string[][] = [];
  for (const chunk of argumentGroups(checked)) {
    const pathspecs = chunk.map((path) => `:(literal,icase)${path}`);
    const [status, hiddenPaths] = await Promise.all([
      runRepositoryGit(
        git,
        directory,
        [
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all",
          "--ignored=matching",
          "--no-renames",
          "--",
          ...pathspecs,
        ],
        {
          literalPathspecs: false,
          globalArguments: ["--no-optional-locks"],
          maxOutputBytes: 16 * 1_048_576,
        },
      ),
      hiddenFiles(git, directory, pathspecs),
    ]);
    statuses.push(status.split("\0"));
    marked.push(hiddenPaths);
  }
  const hidden = marked.flat();
  const existing = await changeIo(() =>
    Promise.all(hidden.map((path) => exists(join(directory, path)))),
  );
  const edited = [
    ...new Set([
      ...statuses
        .flat()
        .filter((record) => record.length > 3 && hasLocalEdits(record))
        .map((record) => record.slice(3)),
      ...hidden.filter((_, index) => existing[index]),
    ]),
  ].sort();
  if (edited.length === 0) return;
  const identities = await worktreeIdentities(directory, edited);
  const confirmed = fingerprint(...identities);
  if (overwrite === confirmed) return;
  throw {
    _tag: "RestoreOverwrites",
    paths: edited.slice(0, listedOverwrites),
    count: edited.length,
    fingerprint: confirmed,
  } satisfies RestoreOverwrites;
}

function hasLocalEdits(record: string) {
  const state = record.slice(0, 2);
  return (
    state.includes("U") ||
    state === "AA" ||
    state === "DD" ||
    (state[1] !== " " && state[1] !== "D")
  );
}

async function blockingAncestors(directory: string, paths: readonly string[]) {
  const ancestors = new Set(
    paths.flatMap((path) =>
      path
        .split("/")
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join("/")),
    ),
  );
  const blocking = await Promise.all(
    [...ancestors].map(async (ancestor) => {
      const info = await lstat(join(directory, ancestor)).catch(() => null);
      return info !== null && !info.isDirectory() ? [ancestor] : [];
    }),
  );
  return blocking.flat();
}

function exists(target: string) {
  return lstat(target).then(
    () => true,
    () => false,
  );
}

function isFolder(target: string) {
  return lstat(target).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

async function removeFile(target: string) {
  await rm(target, { force: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOTDIR") throw error;
  });
}

async function sourcePaths(
  git: GitCommandRunner,
  directory: string,
  source: string,
  paths: readonly string[],
) {
  const listed = new Map<string, string | undefined>();
  for (const chunk of argumentGroups(paths)) {
    const output = await runRepositoryGit(git, directory, [
      "ls-tree",
      "-z",
      source,
      "--",
      ...chunk,
    ]);
    for (const entry of output.split("\0").filter(Boolean)) {
      const tab = entry.indexOf("\t");
      listed.set(entry.slice(tab + 1), entry.slice(0, tab).split(" ")[1]);
    }
  }
  return listed;
}

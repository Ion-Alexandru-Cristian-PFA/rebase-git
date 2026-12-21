import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import {
  type ChangedFile,
  changesFailed,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { SaveStash } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { uninterruptible } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { argumentGroups } from "#server/features/repository-changes/git/change-files.ts";
import {
  applyPatchFile,
  withPatch,
} from "#server/features/repository-changes/git/change-patches.ts";
import { readChanges } from "#server/features/repository-changes/git/read-changes.ts";
import {
  applyChanges,
  verifyChangedFiles,
} from "#server/features/repository-changes/repository-changes.ts";
import type { GitLfs } from "#server/features/repository-lfs/git-lfs.ts";
import {
  describeStash,
  dropEntry,
  requireStashIndex,
  stashRejected,
} from "#server/features/repository-stashes/stash-entries.ts";

interface StashSnapshot {
  readonly base: string;
  readonly index: string;
  readonly worktree: string;
  readonly untracked: string | null;
  readonly subject: string | null;
}

export async function saveStash(
  git: GitCommandRunner,
  lfs: GitLfs,
  command: SaveStash,
) {
  const directory = command.worktreePath;
  const { snapshot, files: worktree } = await readChanges(git, {
    ...command,
    amend: false,
  });
  if (snapshot.revision !== command.revision)
    throw changesFailed(
      "Stale",
      "The repository changed. Review the refreshed changes and try again.",
    );
  const head = snapshot.head;
  if (head === null) throw stashRejected("Unborn");
  const files = selectedFiles(snapshot[command.section], command.paths);
  if (command.section === "staged")
    await requireOriginalPathsFree(git, directory, files);
  const target =
    command.into === null
      ? {
          base: head,
          index: head,
          worktree: head,
          untracked: null,
          subject: null,
        }
      : await readTarget(git, directory, command.into);
  const [trees, label] = await Promise.all([
    buildTrees(git, command, head, target, files),
    baseLabel(git, directory, target),
  ]);
  const message =
    target.subject ??
    (command.name === undefined
      ? `WIP on ${label.branch}: ${label.commit}`
      : `On ${label.branch}: ${command.name}`);
  const oid = await commitStash(git, directory, target, trees, {
    label: `${label.branch}: ${label.commit}`,
    message,
  });
  return uninterruptible(() =>
    moveToStash(git, lfs, command, worktree, { oid, message }),
  );
}

async function moveToStash(
  git: GitCommandRunner,
  lfs: GitLfs,
  command: SaveStash,
  worktree: Parameters<typeof verifyChangedFiles>[1],
  { oid, message }: { readonly oid: string; readonly message: string },
) {
  const directory = command.worktreePath;
  await runRepositoryGit(git, directory, [
    "stash",
    "store",
    "--message",
    message,
    oid,
  ]);
  try {
    await applyChanges(
      {
        ...command,
        amend: false,
        action: "discard",
        selection: { _tag: "Files", paths: command.paths },
      },
      git,
      lfs,
      false,
    );
  } catch (error) {
    const untouched = await verifyChangedFiles(directory, worktree).then(
      () => true,
      () => false,
    );
    if (!(error instanceof Error) && untouched && oid !== command.into)
      await requireStashIndex(git, directory, oid)
        .then((entry) => dropEntry(git, directory, entry))
        .catch(() => undefined);
    throw error;
  }
  if (command.into !== null && command.into !== oid) {
    const previous = await requireStashIndex(git, directory, command.into);
    await dropEntry(git, directory, previous);
  }
  return { oid };
}

function selectedFiles(
  files: readonly ChangedFile[],
  paths: readonly string[],
) {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const selected = paths.map((path) => byPath.get(path));
  if (selected.some((file) => file === undefined))
    throw changesFailed(
      "Stale",
      "A selected file has changed. Refresh the changes and try again.",
    );
  const chosen = selected.filter((file) => file !== undefined);
  if (chosen.some((file) => file.status === "U"))
    throw changesFailed(
      "Conflict",
      "Resolve this file's merge conflict before stashing it.",
    );
  return chosen;
}

async function requireOriginalPathsFree(
  git: GitCommandRunner,
  directory: string,
  files: readonly ChangedFile[],
) {
  const originals = files.flatMap(({ path, previousPath, status }) =>
    status === "D" ? [path] : previousPath === null ? [] : [previousPath],
  );
  const folders = new Set(originals.map((path) => `${path}/`));
  for (const paths of argumentGroups(originals)) {
    const untracked = await runRepositoryGit(git, directory, [
      "ls-files",
      "--others",
      "-z",
      "--",
      ...paths,
    ]);
    const occupied = untracked
      .split("\0")
      .find((path) => path !== "" && !folders.has(path));
    if (occupied !== undefined)
      throw changesFailed(
        "Conflict",
        `${occupied} would be overwritten and the stash has no copy of it. Move it first.`,
      );
  }
}

async function readTarget(
  git: GitCommandRunner,
  directory: string,
  oid: string,
) {
  const { subject } = await requireStashIndex(git, directory, oid);
  const [base, index, untracked = null] = (
    await runRepositoryGit(git, directory, [
      "rev-list",
      "--parents",
      "--max-count=1",
      oid,
      "--",
    ])
  )
    .trim()
    .split(" ")
    .slice(1);
  if (base === undefined || index === undefined)
    throw stashRejected("DoesNotFit");
  return {
    base,
    index,
    worktree: oid,
    untracked,
    subject,
  } satisfies StashSnapshot;
}

function buildTrees(
  git: GitCommandRunner,
  command: SaveStash,
  head: string,
  target: StashSnapshot,
  files: readonly ChangedFile[],
) {
  const directory = command.worktreePath;
  const staged = command.section === "staged";
  const created = files.filter((file) => file.status === "?");
  const tracked = files.filter((file) => file.status !== "?");
  return withPatch(
    git,
    directory,
    staged ? ["--cached", head] : [],
    tracked.flatMap((file) =>
      file.previousPath === null ? [file.path] : [file.path, file.previousPath],
    ),
    (patchFile) =>
      withTemporaryIndex(git, directory, async (indexFile) => ({
        index: await buildTree(
          git,
          directory,
          indexFile,
          target.index,
          staged ? patchFile : null,
        ),
        worktree: await buildTree(
          git,
          directory,
          indexFile,
          target.worktree,
          patchFile,
        ),
        untracked:
          target.untracked === null && created.length === 0
            ? null
            : await untrackedTree(
                git,
                directory,
                indexFile,
                target.untracked,
                created.map((file) => file.path),
              ),
      })),
  );
}

async function withTemporaryIndex<Value>(
  git: GitCommandRunner,
  directory: string,
  use: (indexFile: string) => Promise<Value>,
) {
  const index = await runRepositoryGit(git, directory, [
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "index",
  ]);
  const path = `${index.trim()}.rebase-stash-${randomUUID()}`;
  try {
    return await use(path);
  } finally {
    await Promise.all([
      rm(path, { force: true }),
      rm(`${path}.lock`, { force: true }),
    ]);
  }
}

async function buildTree(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
  from: string | null,
  patchFile: string | null,
  added: readonly string[] = [],
) {
  await runRepositoryGit(
    git,
    directory,
    from === null ? ["read-tree", "--empty"] : ["read-tree", `${from}^{tree}`],
    { indexFile },
  );
  if (patchFile !== null)
    await applyPatchFile(git, directory, ["--cached", "--3way"], patchFile, {
      indexFile,
    }).catch((error) => {
      throw isGitFailed(error) ? stashRejected("DoesNotFit") : error;
    });
  if (added.length > 0)
    await runRepositoryGit(
      git,
      directory,
      ["update-index", "-z", "--add", "--stdin"],
      { indexFile, input: `${added.join("\0")}\0` },
    );
  return (
    await runRepositoryGit(git, directory, ["write-tree"], { indexFile })
  ).trim();
}

async function untrackedTree(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
  from: string | null,
  paths: readonly string[],
) {
  if (from !== null) {
    const stashed = new Set(
      (
        await runRepositoryGit(git, directory, [
          "ls-tree",
          "-r",
          "-z",
          "--name-only",
          from,
        ])
      ).split("\0"),
    );
    if (paths.some((path) => stashed.has(path)))
      throw stashRejected("DoesNotFit");
  }
  return buildTree(git, directory, indexFile, from, null, paths);
}

async function commitStash(
  git: GitCommandRunner,
  directory: string,
  target: StashSnapshot,
  trees: {
    readonly index: string;
    readonly worktree: string;
    readonly untracked: string | null;
  },
  { label, message }: { readonly label: string; readonly message: string },
) {
  const commit = async (
    tree: string,
    text: string,
    parents: readonly string[],
  ) =>
    (
      await runRepositoryGit(git, directory, [
        "commit-tree",
        tree,
        ...parents.flatMap((parent) => ["-p", parent]),
        "-m",
        text,
      ])
    ).trim();
  const [index, untracked] = await Promise.all([
    commit(trees.index, `index on ${label}`, [target.base]),
    trees.untracked === null
      ? null
      : commit(trees.untracked, `untracked files on ${label}`, []),
  ]);
  return commit(trees.worktree, message, [
    target.base,
    index,
    ...(untracked === null ? [] : [untracked]),
  ]);
}

async function baseLabel(
  git: GitCommandRunner,
  directory: string,
  target: StashSnapshot,
) {
  const [branch, commit] = await Promise.all([
    target.subject === null
      ? runRepositoryGit(
          git,
          directory,
          ["symbolic-ref", "--short", "--quiet", "HEAD"],
          { exitCodes: [0, 1] },
        ).then((output) => output.trim())
      : (describeStash(target.subject).branch ?? ""),
    runRepositoryGit(git, directory, [
      "log",
      "-1",
      "--no-show-signature",
      "--format=%h %s",
      target.base,
      "--",
    ]).then((output) => output.trim()),
  ]);
  return { branch: branch === "" ? "(no branch)" : branch, commit };
}

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReadChangeDiff } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
  runRepositoryGitBytes,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  safeChangePath,
  worktreeFile,
} from "#server/features/repository-changes/git/change-files.ts";
import {
  binary,
  buildChangeDiff,
  isFileMode,
} from "#server/repository/comparison/build-change-diff.ts";
import { diffByteLimit } from "#server/repository/comparison/read-blobs.ts";
import {
  objectFile,
  type RepositoryFileContent,
  resolveLargeFile,
} from "#server/repository/comparison/read-object-file.ts";

export async function readChangeDiff(
  git: GitCommandRunner,
  command: ReadChangeDiff,
  comparisonBase: string | Promise<string>,
  index: GitCommandOptions = {},
) {
  const previousPath =
    command.section === "staged" ? command.previousPath : null;
  const original = async () =>
    objectFile(
      git,
      command.worktreePath,
      previousPath ?? command.path,
      command.section === "staged"
        ? { ...index, tree: await comparisonBase }
        : index,
    );
  const [base, , before, after] = await Promise.all([
    comparisonBase,
    safeChangePath(command.worktreePath, command.path),
    original(),
    command.section === "staged"
      ? objectFile(git, command.worktreePath, command.path, index)
      : readWorktreeFile(git, command.worktreePath, command.path, index),
  ]);
  return buildChangeDiff(
    command.path,
    base,
    before,
    command.section === "staged"
      ? after
      : await withGitMode(git, command.worktreePath, after, before),
    {
      previousPath: previousPath ?? command.path,
      whole: command.whole,
      ignoreWhitespace: command.ignoreWhitespace,
    },
  );
}

export async function withGitMode(
  git: GitCommandRunner,
  directory: string,
  working: RepositoryFileContent,
  recorded: RepositoryFileContent,
) {
  if (
    working.mode === recorded.mode ||
    !isFileMode(working.mode) ||
    !isFileMode(recorded.mode)
  )
    return working;
  const tracked = await runRepositoryGit(git, directory, [
    "config",
    "--type=bool",
    "--default=true",
    "--get",
    "core.fileMode",
  ]);
  return tracked.trim() === "true"
    ? working
    : { ...working, mode: recorded.mode };
}

export async function readWorktreeFile(
  git: GitCommandRunner,
  directory: string,
  path: string,
  index: GitCommandOptions = {},
) {
  const working = await worktreeFile(directory, path);
  if (
    !isFileMode(working.mode) ||
    working.content === null ||
    binary(working.content)
  )
    return working;
  return resolveLargeFile(git, directory, {
    ...working,
    content: await cleanFileContent(
      git,
      index,
      directory,
      path,
      working.content,
    ),
  });
}

async function cleanFileContent(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  path: string,
  content: Buffer,
) {
  if (
    !content.includes(13) &&
    !(await needsCleanFilter(git, index, directory, path))
  )
    return content;
  return throughCleanFilter(git, index, directory, path, content);
}

async function throughCleanFilter(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  path: string,
  content: Buffer,
) {
  const objectDirectory = await changeIo(() =>
    mkdtemp(join(tmpdir(), "rebase-scratch-")),
  );
  try {
    const oid = (
      await runRepositoryGit(
        git,
        directory,
        ["hash-object", "-w", `--path=${path}`, "--stdin"],
        { ...index, input: content.toString("utf8"), objectDirectory },
      )
    ).trim();
    return await runRepositoryGitBytes(
      git,
      directory,
      ["cat-file", "blob", oid],
      { ...index, objectDirectory, maxOutputBytes: diffByteLimit },
    );
  } finally {
    await rm(objectDirectory, { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
}

const inactiveSafeCrlfValues = new Set(["false", "0", "no", "off", "warn"]);

export async function requireSafeLineEndings(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  path: string,
) {
  const safeCrlf = await runRepositoryGit(
    git,
    directory,
    ["config", "--default", "false", "--get", "core.safecrlf"],
    index,
  );
  if (inactiveSafeCrlfValues.has(safeCrlf.trim().toLowerCase())) return;
  const { mode, content } = await worktreeFile(directory, path);
  if (isFileMode(mode) && content !== null)
    await throughCleanFilter(git, index, directory, path, content);
}

async function needsCleanFilter(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  path: string,
) {
  const attributes = await runRepositoryGit(
    git,
    directory,
    ["check-attr", "-z", "--all", "--", path],
    index,
  );
  const fields = attributes.split("\0");
  for (let i = 1; i < fields.length; i += 3) {
    const attribute = fields[i];
    if (
      attribute === "filter" ||
      attribute === "ident" ||
      attribute === "working-tree-encoding"
    )
      return true;
  }
  return false;
}

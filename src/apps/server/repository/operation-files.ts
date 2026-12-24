import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { OperationKind } from "#contracts/repository-operations/repository-operations.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  inBatches,
  inspect,
  operationFileStamp,
  unlessMissing,
} from "#server/repository/operation-inspection.ts";
import type {
  Metadata,
  WorktreeStatus,
} from "#server/repository/repository-operation.ts";

const mainlineOption = /mainline\s*=\s*(\d+)/;

export function unstagedPaths(
  kind: OperationKind,
  { status, submodules }: Pick<WorktreeStatus, "status" | "submodules">,
) {
  return status
    .filter((record) => {
      if (!isUnstaged(record)) return false;
      const submodule = submodules.get(statusPath(record));
      return (
        submodule === undefined ||
        (kind !== "rebase" && !isStaged(record) && submodule.startsWith("SC"))
      );
    })
    .map(statusPath);
}

export async function operationFilesLeftOut(
  git: GitCommandRunner,
  worktreePath: string,
  kind: OperationKind,
  metadata: Metadata,
  worktree: Pick<WorktreeStatus, "head" | "status" | "submodules">,
) {
  const [{ changed, added }, resolved] = await Promise.all([
    operationFiles(git, worktreePath, metadata, worktree.head),
    inspect(git, worktreePath, ["ls-files", "--resolve-undo", "-z"]),
  ]);
  const files = new Set([
    ...changed,
    ...resolved
      .split("\0")
      .filter(Boolean)
      .map((record) => record.slice(record.indexOf("\t") + 1)),
  ]);
  const known = new Set(worktree.status.map(statusPath));
  return [
    ...(await stageable(
      worktreePath,
      added.filter((path) => !known.has(path)),
    )),
    ...unstagedPaths(kind, worktree).filter((path) => files.has(path)),
  ];
}

async function operationFiles(
  git: GitCommandRunner,
  worktreePath: string,
  metadata: Metadata,
  head: string | null,
) {
  const current = head ?? (await emptyTree(git, worktreePath));
  if (metadata.AUTO_MERGE !== null)
    return changedFiles(git, worktreePath, current, metadata.AUTO_MERGE.trim());
  const sources = await operationSources(git, worktreePath, metadata, current);
  const files = await Promise.all(
    sources.map(async ({ base, result }) => {
      const [source, missing] = await Promise.all([
        changedFiles(git, worktreePath, base, result),
        changedFiles(git, worktreePath, current, result),
      ]);
      const brought = new Set(source.changed);
      return {
        changed: missing.changed.filter((path) => brought.has(path)),
        added: missing.added.filter((path) => brought.has(path)),
      };
    }),
  );
  return {
    changed: files.flatMap(({ changed }) => changed),
    added: [...new Set(files.flatMap(({ added }) => added))],
  };
}

async function operationSources(
  git: GitCommandRunner,
  worktreePath: string,
  metadata: Metadata,
  head: string,
) {
  const revision = async (...args: string[]) =>
    (await inspect(git, worktreePath, args, { exitCodes: [0, 1] })).trim() ||
    (await emptyTree(git, worktreePath));
  if (metadata.MERGE_HEAD !== null)
    return Promise.all(
      metadata.MERGE_HEAD.trim()
        .split("\n")
        .map(async (result) => ({
          base: await revision("merge-base", head, result),
          result,
        })),
    );
  const mainline =
    mainlineOption.exec(metadata["sequencer/opts"] ?? "")?.[1] ?? "1";
  const parentOf = (commit: string) =>
    revision("rev-parse", "--verify", "--quiet", `${commit}^${mainline}`);
  const picked = (
    metadata.CHERRY_PICK_HEAD ?? metadata["rebase-merge/stopped-sha"]
  )?.trim();
  if (picked !== undefined)
    return [{ base: await parentOf(picked), result: picked }];
  const reverted = metadata.REVERT_HEAD?.trim();
  return reverted === undefined
    ? []
    : [{ base: reverted, result: await parentOf(reverted) }];
}

async function emptyTree(git: GitCommandRunner, worktreePath: string) {
  return (
    await inspect(git, worktreePath, ["hash-object", "-t", "tree", "--stdin"], {
      input: "",
    })
  ).trim();
}

async function changedFiles(
  git: GitCommandRunner,
  worktreePath: string,
  from: string,
  to: string,
) {
  const fields = (
    await inspect(git, worktreePath, [
      "diff",
      "--name-status",
      "--no-renames",
      "--ignore-submodules=none",
      "-z",
      from,
      to,
      "--",
    ])
  ).split("\0");
  const changed: string[] = [];
  const added: string[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const path = fields[index + 1] ?? "";
    changed.push(path);
    if (fields[index] === "A") added.push(path);
  }
  return { changed, added };
}

export async function newFilesLeftOut(
  git: GitCommandRunner,
  worktreePath: string,
  head: string | null,
  revision: string,
) {
  const from = head ?? (await emptyTree(git, worktreePath));
  const { added } = await changedFiles(git, worktreePath, from, revision);
  return stageable(worktreePath, added);
}

async function stageable(worktreePath: string, paths: readonly string[]) {
  const present = await inBatches(paths, async (path) => {
    const info = await unlessMissing(
      lstat(join(worktreePath, path)),
      `Could not inspect ${path}.`,
    );
    return (
      info !== null &&
      (!info.isDirectory() ||
        (await operationFileStamp(worktreePath, join(path, ".git"))) !== null)
    );
  });
  return paths.filter((_, index) => present[index]);
}

export function isStaged(record: string) {
  return record[0] !== " ";
}

function isUnstaged(record: string) {
  return record[1] !== " ";
}

export function statusPath(record: string) {
  return record.slice(3);
}

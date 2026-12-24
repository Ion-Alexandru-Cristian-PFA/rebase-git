import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IndexEntry } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  fullListing,
  type GitCommandOptions,
  type GitCommandRunner,
  isGitFailed,
  isGitRejection,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { parentFolders } from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { argumentGroups } from "#server/features/repository-changes/git/change-files.ts";
import {
  blobBytesLimit,
  readBlobs,
} from "#server/repository/comparison/read-blobs.ts";

export type MergedEntry = IndexEntry | "conflict";

interface ChangedEntry {
  readonly path: string;
  readonly from: IndexEntry;
  readonly to: MergedEntry;
}

export interface IndexEntries {
  readonly at: (path: string) => MergedEntry;
  readonly changed: readonly ChangedEntry[];
}

export async function changedEntries(
  git: GitCommandRunner,
  directory: string,
  compared: readonly string[],
  options: GitCommandOptions = {},
) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "diff",
      "--raw",
      "-z",
      "--no-abbrev",
      "--no-renames",
      "--ignore-submodules=none",
      ...compared,
    ],
    { ...fullListing, ...options },
  );
  const fields = output.split("\0");
  const changed: ChangedEntry[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [fromMode, toMode, fromOid, toOid, status] = (fields[index] ?? "")
      .slice(1)
      .split(" ");
    changed.push({
      path: fields[index + 1] ?? "",
      from: indexEntry(fromMode, fromOid),
      to: status === "U" ? "conflict" : indexEntry(toMode, toOid),
    });
  }
  return changed;
}

function indexEntry(mode = "000000", oid = ""): IndexEntry {
  return mode === "000000" ? null : { mode, oid };
}

export async function treeEntries(
  git: GitCommandRunner,
  directory: string,
  tree: string,
  paths: readonly string[],
) {
  const entries = new Map<string, IndexEntry>();
  for (const group of argumentGroups(paths)) {
    const output = await runRepositoryGit(
      git,
      directory,
      ["ls-tree", "-z", tree, "--", ...group],
      fullListing,
    );
    for (const line of output.split("\0").filter(Boolean)) {
      const tab = line.indexOf("\t");
      const [mode = "", type, oid = ""] = line.slice(0, tab).split(" ");
      if (type !== "tree") entries.set(line.slice(tab + 1), { mode, oid });
    }
  }
  return entries;
}

export async function readIndexEntries(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
  tree: string,
  inTree: ReadonlyMap<string, MergedEntry>,
): Promise<IndexEntries> {
  const changed = await changedEntries(git, directory, ["--cached", tree], {
    indexFile,
  });
  const entries = new Map([
    ...inTree,
    ...changed.map(({ path, to }) => [path, to] as const),
  ]);
  return { changed, at: (path) => entries.get(path) ?? null };
}

export function sameEntry(left: MergedEntry, right: MergedEntry) {
  if (left === null || right === null) return left === right;
  return (
    left !== "conflict" &&
    right !== "conflict" &&
    left.mode === right.mode &&
    left.oid === right.oid
  );
}

export async function mergeEntries(
  git: GitCommandRunner,
  directory: string,
  base: MergedEntry,
  ours: MergedEntry,
  theirs: MergedEntry,
  overlap: "conflict" | "ours" = "conflict",
): Promise<MergedEntry> {
  if (base === "conflict" || ours === "conflict" || theirs === "conflict")
    return "conflict";
  if (sameEntry(ours, theirs) || sameEntry(theirs, base)) return ours;
  if (sameEntry(ours, base)) return theirs;
  if (!isFile(base) || !isFile(ours) || !isFile(theirs)) return "conflict";
  const mode = ours.mode === base.mode ? theirs.mode : ours.mode;
  if (ours.oid === theirs.oid || theirs.oid === base.oid)
    return { mode, oid: ours.oid };
  if (ours.oid === base.oid) return { mode, oid: theirs.oid };
  const oid = await mergeBlobs(
    git,
    directory,
    [ours.oid, base.oid, theirs.oid],
    overlap,
  );
  return oid === null ? "conflict" : { mode, oid };
}

function isFile(entry: IndexEntry): entry is NonNullable<IndexEntry> {
  return entry?.mode.startsWith("100") === true;
}

async function mergeBlobs(
  git: GitCommandRunner,
  directory: string,
  oids: readonly string[],
  overlap: "conflict" | "ours",
) {
  const blobs = await readBlobs(git, directory, oids, blobBytesLimit);
  const contents = oids.map((oid) => blobs.get(oid)?.content ?? null);
  const scratch = await changeIo(() =>
    mkdtemp(join(tmpdir(), "rebase-merge-")),
  );
  try {
    const files = oids.map((_, index) => join(scratch, String(index)));
    for (const [index, content] of contents.entries()) {
      if (content === null) return null;
      await changeIo(() =>
        writeFile(join(scratch, String(index)), content, { mode: 0o600 }),
      );
    }
    await runRepositoryGit(
      git,
      directory,
      [
        "merge-file",
        "--quiet",
        ...(overlap === "ours" ? ["--ours"] : []),
        ...files,
      ],
      {
        globalArguments: ["-c", "merge.conflictStyle=merge"],
      },
    );
    const oid = await runRepositoryGit(git, directory, [
      "hash-object",
      "-w",
      "--no-filters",
      "--",
      join(scratch, "0"),
    ]);
    return oid.trim();
  } catch (error) {
    if (isGitFailed(error) && isGitRejection(error)) return null;
    throw error;
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function blockedPaths(
  { changed }: IndexEntries,
  next: ReadonlyMap<string, IndexEntry>,
) {
  const staying = changed.flatMap(({ path, to }) =>
    to === null || next.get(path) === null ? [] : [path],
  );
  const files = new Set(staying);
  const folders = new Set(staying.flatMap(parentFolders));
  return [...next].flatMap(([path, entry]) =>
    entry !== null &&
    (folders.has(path) || parentFolders(path).some((name) => files.has(name)))
      ? [path]
      : [],
  );
}

export async function writeIndexEntries(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
  next: ReadonlyMap<string, IndexEntry>,
) {
  const update = async (args: readonly string[], lines: readonly string[]) => {
    if (lines.length === 0) return;
    await runRepositoryGit(git, directory, ["update-index", "-z", ...args], {
      indexFile,
      input: `${lines.join("\0")}\0`,
    });
  };
  await update(
    ["--force-remove", "--stdin"],
    [...next].flatMap(([path, entry]) => (entry === null ? [path] : [])),
  );
  await update(
    ["--index-info"],
    [...next].flatMap(([path, entry]) =>
      entry === null ? [] : [`${entry.mode} ${entry.oid}\t${path}`],
    ),
  );
}

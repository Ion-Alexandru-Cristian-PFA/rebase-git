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

type Overlap = "conflict" | "ours" | "theirs";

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
  overlap: Overlap = "conflict",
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
  overlap: Overlap,
) {
  const blobs = await readBlobs(git, directory, oids, blobBytesLimit);
  const contents = oids.map((oid) => blobs.get(oid)?.content ?? null);
  return withScratch(async (scratch) => {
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
        ...(overlap === "conflict" ? [] : [`--${overlap}`]),
        ...files,
      ],
      {
        globalArguments: ["-c", "merge.conflictStyle=merge"],
      },
    );
    return writeBlob(git, directory, join(scratch, "0"));
  }).catch((error: unknown) => {
    if (isGitFailed(error) && isGitRejection(error)) return null;
    throw error;
  });
}

export async function applySharedEdits(
  git: GitCommandRunner,
  directory: string,
  base: IndexEntry,
  left: IndexEntry,
  right: IndexEntry,
): Promise<IndexEntry> {
  if (!isFile(base) || !isFile(left) || !isFile(right)) return base;
  const mode = left.mode === right.mode ? left.mode : base.mode;
  const [blobs, inLeft, inRight] = await Promise.all([
    readBlobs(git, directory, [base.oid], blobBytesLimit),
    readHunks(git, directory, base.oid, left.oid),
    readHunks(git, directory, base.oid, right.oid),
  ]);
  const content = blobs.get(base.oid)?.content;
  const known = new Set(inLeft);
  const shared = inRight.filter((hunk) => known.has(hunk));
  if (content == null || shared.length === 0) return { mode, oid: base.oid };
  const lines = content.toString("latin1").split(/(?<=\n)/);
  for (const hunk of shared.reverse()) {
    const [, start = "", count = "1"] =
      /^@@ -(\d+)(?:,(\d+))?/.exec(hunk) ?? [];
    const added = [...hunk.matchAll(/^\+([^\n]*\n)(\\)?/gm)].map(
      ([, line = "", unended]) =>
        unended === undefined ? line : line.slice(0, -1),
    );
    const removed = Number(count);
    lines.splice(Number(start) - (removed === 0 ? 0 : 1), removed, ...added);
  }
  return withScratch(async (scratch) => {
    const file = join(scratch, "0");
    await changeIo(() =>
      writeFile(file, lines.join(""), { encoding: "latin1", mode: 0o600 }),
    );
    return { mode, oid: await writeBlob(git, directory, file) };
  });
}

async function readHunks(
  git: GitCommandRunner,
  directory: string,
  from: string,
  to: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "diff",
      "--unified=0",
      "--inter-hunk-context=0",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      from,
      to,
    ],
    { ...fullListing, outputEncoding: "latin1" },
  );
  return output
    .split(/^(?=@@ )/m)
    .slice(1)
    .map((hunk) => hunk.replace(/^(@@ -\S+).*/, "$1"));
}

async function writeBlob(
  git: GitCommandRunner,
  directory: string,
  file: string,
) {
  const oid = await runRepositoryGit(git, directory, [
    "hash-object",
    "-w",
    "--no-filters",
    "--",
    file,
  ]);
  return oid.trim();
}

async function withScratch<Value>(use: (scratch: string) => Promise<Value>) {
  const scratch = await changeIo(() =>
    mkdtemp(join(tmpdir(), "rebase-merge-")),
  );
  try {
    return await use(scratch);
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
  index: GitCommandOptions,
  next: ReadonlyMap<string, IndexEntry>,
) {
  const update = async (args: readonly string[], lines: readonly string[]) => {
    if (lines.length === 0) return;
    await runRepositoryGit(git, directory, ["update-index", "-z", ...args], {
      ...index,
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

import {
  chmod,
  mkdir,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { changesFailed } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  fullListing,
  type GitCommandRunner,
  runRepositoryGit,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import {
  parentFolders,
  requireNothingInTheWay,
} from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  mapConcurrently,
  removeEmptyFolders,
  safeChangePaths,
} from "#server/features/repository-changes/git/change-files.ts";
import { worktreeEntry } from "#server/repository/comparison/fingerprint.ts";
import {
  readBlobSizes,
  readBlobs,
} from "#server/repository/comparison/read-blobs.ts";

interface TreeEntry {
  readonly mode: string;
  readonly oid: string;
}

type WorktreeEntry = TreeEntry | "missing" | "other";

interface ChangedEntry {
  readonly path: string;
  readonly from: TreeEntry | null;
  readonly to: TreeEntry | null;
}

const blobBytesLimit = 256 * 1_048_576;

export async function planRestore(
  git: GitCommandRunner,
  directory: string,
  from: string,
  to: string,
) {
  const changed = await changedEntries(git, directory, from, to);
  const paths = changed.map((entry) => entry.path);
  const blobs = await readRestoredBlobs(
    git,
    directory,
    changed.flatMap(({ to }) => (to === null ? [] : [to.oid])),
  );
  const removed = changed.flatMap(({ path, to }) =>
    to === null ? [path] : [],
  );
  const emptied = new Set(
    removed.flatMap((path) => [path, ...parentFolders(path)]),
  );
  return async () => {
    await safeChangePaths(directory, paths);
    await requireNothingInTheWay(
      git,
      directory,
      {},
      {
        source: to,
        restored: changed.flatMap(({ path, to }) =>
          to === null ? [] : [path],
        ),
        selected: paths,
      },
    );
    const current = await readWorktree(git, directory, paths);
    for (const { path, from } of changed)
      if (
        !same(current.get(path), from) &&
        !(from === null && (await becomesEmpty(directory, path, emptied)))
      )
        throw changedSinceDiscard();
    for (const path of removed) {
      await changeIo(() => rm(join(directory, path), { force: true }));
      await removeEmptyFolders(directory, path);
    }
    for (const { path, to } of changed) {
      if (to === null) continue;
      const target = join(directory, path);
      const content = blobs.get(to.oid);
      if (content === undefined) await unpackEntry(git, directory, target, to);
      else await changeIo(() => writeEntry(target, to, content));
    }
  };
}

async function becomesEmpty(
  directory: string,
  path: string,
  emptied: ReadonlySet<string>,
) {
  if (!emptied.has(path)) return false;
  const children = await changeIo(() =>
    readdir(join(directory, path), { recursive: true }),
  );
  return children.every((child) =>
    emptied.has(`${path}/${child.replaceAll(sep, "/")}`),
  );
}

async function readRestoredBlobs(
  git: GitCommandRunner,
  directory: string,
  oids: readonly string[],
) {
  const contents = new Map<string, Buffer>();
  if (oids.length === 0) return contents;
  const sizes = await readBlobSizes(git, directory, [...new Set(oids)], {});
  const batches: { oids: string[]; bytes: number }[] = [];
  for (const [oid, bytes] of sizes) {
    if (bytes > blobBytesLimit) continue;
    const last = batches.at(-1);
    if (last !== undefined && last.bytes + bytes <= blobBytesLimit) {
      last.oids.push(oid);
      last.bytes += bytes;
    } else batches.push({ oids: [oid], bytes });
  }
  for (const batch of batches)
    for (const [oid, { content }] of await readBlobs(
      git,
      directory,
      batch.oids,
      blobBytesLimit,
    ))
      if (content !== null) contents.set(oid, content);
  return contents;
}

export async function readWorktree(
  git: GitCommandRunner,
  directory: string,
  paths: readonly string[],
) {
  const stats = await changeIo(() =>
    mapConcurrently(paths, async (path) => {
      const entry = await worktreeEntry(directory, path);
      return entry?.path === path ? entry.info : null;
    }),
  );
  const files = paths.filter((_, index) => stats[index]?.isFile());
  const fileOids =
    files.length === 0
      ? []
      : (
          await runRepositoryGit(
            git,
            directory,
            ["hash-object", "-w", "--no-filters", "--stdin-paths"],
            {
              input: `${files.map(quotedLine).join("\n")}\n`,
              timeoutMilliseconds: worktreeTimeoutMilliseconds,
            },
          )
        )
          .trim()
          .split("\n");
  const entries = new Map<string, WorktreeEntry>();
  let fileIndex = 0;
  for (const [index, path] of paths.entries()) {
    const stat = stats[index];
    if (stat === null || stat === undefined) entries.set(path, "missing");
    else if (stat.isFile())
      entries.set(path, {
        mode:
          process.platform !== "win32" && (stat.mode & 0o111) !== 0
            ? "100755"
            : "100644",
        oid: fileOids[fileIndex++] ?? "",
      });
    else if (stat.isSymbolicLink()) {
      const target = await changeIo(() => readlink(join(directory, path)));
      const oid = await runRepositoryGit(
        git,
        directory,
        ["hash-object", "-w", "--stdin"],
        { input: target },
      );
      entries.set(path, { mode: "120000", oid: oid.trim() });
    } else entries.set(path, "other");
  }
  return entries;
}

async function changedEntries(
  git: GitCommandRunner,
  directory: string,
  from: string,
  to: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    ["diff-tree", "-r", "-z", "--no-renames", from, to],
    fullListing,
  );
  const fields = output.split("\0");
  const changed: ChangedEntry[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [fromMode, toMode, fromOid, toOid] = (fields[index] ?? "")
      .slice(1)
      .split(" ");
    const entry = (mode = "", oid = "") =>
      /^(0+|160000)$/.test(mode) ? null : { mode, oid };
    const from = entry(fromMode, fromOid);
    const to = entry(toMode, toOid);
    if (from !== null || to !== null)
      changed.push({ path: fields[index + 1] ?? "", from, to });
  }
  return changed;
}

async function unpackEntry(
  git: GitCommandRunner,
  directory: string,
  target: string,
  entry: TreeEntry,
) {
  const unpacked = await runRepositoryGit(
    git,
    directory,
    ["unpack-file", entry.oid],
    { timeoutMilliseconds: worktreeTimeoutMilliseconds },
  );
  await changeIo(async () => {
    const file = join(directory, unpacked.trim());
    try {
      await chmod(file, fileMode(entry) & ~process.umask());
      await mkdir(dirname(target), { recursive: true });
      await rename(file, target);
    } finally {
      await rm(file, { force: true });
    }
  });
}

function fileMode(entry: TreeEntry) {
  return entry.mode === "100755" ? 0o755 : 0o644;
}

async function writeEntry(target: string, entry: TreeEntry, bytes: Buffer) {
  await rm(target, { force: true });
  await mkdir(dirname(target), { recursive: true });
  if (entry.mode === "120000") await symlink(bytes.toString(), target);
  else await writeFile(target, bytes, { mode: fileMode(entry) });
}

function same(current: WorktreeEntry | undefined, expected: TreeEntry | null) {
  if (expected === null) return current === "missing";
  return (
    typeof current === "object" &&
    current.mode === expected.mode &&
    current.oid === expected.oid
  );
}

function quotedLine(path: string) {
  if (!/[\n\r]/.test(path) && !path.startsWith('"')) return path;
  const escaped = path
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r");
  return `"${escaped}"`;
}

export function changedSinceDiscard() {
  return changesFailed(
    "Conflict",
    "These files changed after the discard, so they were not restored.",
  );
}

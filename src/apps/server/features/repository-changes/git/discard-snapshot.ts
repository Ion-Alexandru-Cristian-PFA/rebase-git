import { randomUUID } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  changesFailed,
  type DiscardedChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import { requireNothingInTheWay } from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  removeEmptyFolders,
  safeChangePaths,
} from "#server/features/repository-changes/git/change-files.ts";
import { copyIndex } from "#server/features/repository-changes/git/change-index.ts";
import {
  applyPatchFile,
  withPatch,
} from "#server/features/repository-changes/git/change-patches.ts";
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

export async function snapshotChanges(
  git: GitCommandRunner,
  directory: string,
  index: string,
  {
    paths,
    conflicted,
  }: {
    readonly paths: readonly string[];
    readonly conflicted: readonly string[];
  },
) {
  const indexFile = await changeIo(async () => {
    const copy = `${index}.snapshot-${randomUUID()}`;
    await copyIndex(index, copy);
    return copy;
  });
  try {
    const update = async (
      args: readonly string[],
      lines: readonly string[],
    ) => {
      if (lines.length === 0) return;
      await runRepositoryGit(git, directory, ["update-index", "-z", ...args], {
        indexFile,
        input: `${lines.join("\0")}\0`,
      });
    };
    const tree = async () =>
      (
        await runRepositoryGit(git, directory, ["write-tree"], { indexFile })
      ).trim();
    await update(["--force-remove", "--stdin"], conflicted);
    const staged = await tree();
    const worktree = await readWorktree(git, directory, paths);
    await update(
      ["--index-info"],
      paths.flatMap((path) => {
        const entry = worktree.get(path);
        if (entry === "other" || entry === undefined) return [];
        return entry === "missing"
          ? [`0 ${"0".repeat(staged.length)}\t${path}`]
          : [`${entry.mode} ${entry.oid}\t${path}`];
      }),
    );
    return { index: staged, worktree: await tree() };
  } finally {
    await Promise.all([
      rm(indexFile, { force: true }),
      rm(`${indexFile}.lock`, { force: true }),
    ]);
  }
}

export async function restoreDiscarded(
  git: GitCommandRunner,
  directory: string,
  indexFile: string,
  { before, after, intentToAdd }: DiscardedChanges,
) {
  const restore = await planRestore(
    git,
    directory,
    after.worktree,
    before.worktree,
  );
  await withPatch(
    git,
    directory,
    [after.index, before.index],
    "all",
    async (patchFile) => {
      if (patchFile === null) return;
      await applyPatchFile(git, directory, ["--cached"], patchFile, {
        indexFile,
      }).catch((error) => {
        throw isGitFailed(error) ? changedSinceDiscard() : error;
      });
    },
  );
  await restore();
  if (intentToAdd.length > 0)
    await runRepositoryGit(
      git,
      directory,
      [
        "add",
        "--force",
        "--intent-to-add",
        "--pathspec-from-file=-",
        "--pathspec-file-nul",
      ],
      { indexFile, input: `${intentToAdd.join("\0")}\0` },
    );
}

export async function putBack(
  git: GitCommandRunner,
  directory: string,
  before: DiscardedChanges["before"],
  capture: () => Promise<DiscardedChanges["after"]>,
) {
  try {
    const { worktree } = await capture();
    const restore = await planRestore(
      git,
      directory,
      worktree,
      before.worktree,
    );
    await restore();
  } catch {
    throw changesFailed(
      "Conflict",
      `The discard stopped halfway and Git could not put your edits back. They are saved in the Git tree ${before.worktree}.`,
    );
  }
}

async function planRestore(
  git: GitCommandRunner,
  directory: string,
  from: string,
  to: string,
) {
  const changed = await changedEntries(git, directory, from, to);
  const paths = changed.map((entry) => entry.path);
  await safeChangePaths(directory, paths);
  const current = await readWorktree(git, directory, paths);
  if (!changed.every(({ path, from }) => same(current.get(path), from)))
    throw changedSinceDiscard();
  await requireNothingInTheWay(
    git,
    directory,
    {},
    {
      source: to,
      restored: changed.flatMap(({ path, to }) => (to === null ? [] : [path])),
      selected: paths,
    },
  );
  const blobs = await readRestoredBlobs(
    git,
    directory,
    changed.flatMap(({ to }) => (to === null ? [] : [to.oid])),
  );
  const removed = changed.flatMap(({ path, to }) =>
    to === null ? [path] : [],
  );
  return async () => {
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

async function readWorktree(
  git: GitCommandRunner,
  directory: string,
  paths: readonly string[],
) {
  const stats = await changeIo(() =>
    Promise.all(
      paths.map((path) =>
        lstat(join(directory, path)).catch((error) => {
          const { code } = error as NodeJS.ErrnoException;
          if (code === "ENOENT" || code === "ENOTDIR") return null;
          throw error;
        }),
      ),
    ),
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
  const output = await runRepositoryGit(git, directory, [
    "diff-tree",
    "-r",
    "-z",
    "--no-renames",
    from,
    to,
  ]);
  const fields = output.split("\0");
  const changed: ChangedEntry[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [fromMode, toMode, fromOid, toOid] = (fields[index] ?? "")
      .slice(1)
      .split(" ");
    const entry = (mode = "", oid = "") =>
      /^0+$/.test(mode) ? null : { mode, oid };
    changed.push({
      path: fields[index + 1] ?? "",
      from: entry(fromMode, fromOid),
      to: entry(toMode, toOid),
    });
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
    await chmod(file, fileMode(entry) & ~process.umask());
    await mkdir(dirname(target), { recursive: true });
    await rename(file, target);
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
  if (expected === null) return current === "missing" || current === "other";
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

function changedSinceDiscard() {
  return changesFailed(
    "Conflict",
    "These files changed after the discard, so they were not restored.",
  );
}

import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readlink,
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
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { safeChangePaths } from "#server/features/repository-changes/git/change-files.ts";
import { copyIndex } from "#server/features/repository-changes/git/change-index.ts";
import {
  applyPatchFile,
  withPatch,
} from "#server/features/repository-changes/git/change-patches.ts";
import {
  readBlobSizes,
  readBlobs,
  unreadableBlob,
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
  { before, after }: DiscardedChanges,
) {
  const changed = await changedEntries(
    git,
    directory,
    after.worktree,
    before.worktree,
  );
  const paths = changed.map((entry) => entry.path);
  await safeChangePaths(directory, paths);
  const current = await readWorktree(git, directory, paths);
  if (!changed.every(({ path, from }) => same(current.get(path), from)))
    throw changedSinceDiscard();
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
  const blobs = await readRestoredBlobs(
    git,
    directory,
    changed.flatMap(({ to }) => (to === null ? [] : [to.oid])),
  );
  const contents = changed.map(({ to }) => {
    if (to === null) return null;
    const content = blobs.get(to.oid);
    if (content === undefined) throw unreadableBlob();
    return content;
  });
  await changeIo(async () => {
    for (const [index, { path, to }] of changed.entries())
      await writeEntry(join(directory, path), to, contents[index] ?? null);
  });
}

async function readRestoredBlobs(
  git: GitCommandRunner,
  directory: string,
  oids: readonly string[],
) {
  const contents = new Map<string, Buffer>();
  if (oids.length === 0) return contents;
  const sizes = await readBlobSizes(git, directory, [...new Set(oids)], {});
  if ([...sizes.values()].some((bytes) => bytes > blobBytesLimit))
    throw changesFailed(
      "Unsupported",
      "A discarded file is too large to restore.",
    );
  const batches: { oids: string[]; bytes: number }[] = [];
  for (const [oid, bytes] of sizes) {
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

async function writeEntry(
  target: string,
  entry: TreeEntry | null,
  bytes: Buffer | null,
) {
  await rm(target, { force: true });
  if (entry === null || bytes === null) return;
  await mkdir(dirname(target), { recursive: true });
  if (entry.mode === "120000") await symlink(bytes.toString(), target);
  else
    await writeFile(target, bytes, {
      mode: entry.mode === "100755" ? 0o755 : 0o644,
    });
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

function changedSinceDiscard() {
  return changesFailed(
    "Conflict",
    "These files changed after the discard, so they were not restored.",
  );
}

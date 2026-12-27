import { constants, type Dirent } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readlink,
  symlink,
  utimes,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";

export async function ignoredEntries(git: GitCommandRunner, directory: string) {
  const output = await runRepositoryGit(git, directory, [
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "--no-empty-directory",
  ]);
  return output.split("\0").filter((entry) => entry !== "");
}

export async function copyIgnoredFiles(
  git: GitCommandRunner,
  from: string,
  to: string,
) {
  let skipped = 0;
  const attempt = <Value>(copy: Promise<Value>) =>
    copy.catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") skipped++;
      return undefined;
    });
  const copyFolder = async (folder: string) => {
    const children = await readdir(join(from, folder), { withFileTypes: true });
    if (children.some(({ name }) => name === ".git")) return [];
    await mkdir(join(to, folder));
    return children.map((child) => ({ path: join(folder, child.name), child }));
  };
  const entries = await ignoredEntries(git, from);
  const parents = new Set(entries.map((entry) => dirname(join(to, entry))));
  await mapConcurrently([...parents], (parent) =>
    attempt(mkdir(parent, { recursive: true })),
  );
  const files = entries.filter((entry) => !entry.endsWith("/"));
  let folders = entries.filter((entry) => entry.endsWith("/"));
  while (folders.length > 0) {
    const found = await mapConcurrently(folders, (folder) =>
      attempt(copyFolder(folder)),
    );
    const isFolder = ({ child }: { readonly child: Dirent }) =>
      child.isDirectory();
    const children = found.flatMap((listed) => listed ?? []);
    folders = children.filter(isFolder).map(({ path }) => path);
    for (const entry of children) if (!isFolder(entry)) files.push(entry.path);
  }
  await mapConcurrently(files, (file) => attempt(copyEntry(from, to, file)));
  return skipped;
}

export async function filesUnlike(
  original: string,
  copy: string,
  files: readonly string[],
) {
  const unlike = await mapConcurrently(files, async (file) => {
    const [before, now] = await Promise.all(
      [original, copy].map((folder) =>
        lstat(join(folder, file)).catch(() => undefined),
      ),
    );
    return before !== undefined &&
      now !== undefined &&
      (now.isSymbolicLink()
        ? before.isSymbolicLink()
        : before.isFile() &&
          before.size === now.size &&
          Math.abs(before.mtimeMs - now.mtimeMs) < 1)
      ? []
      : [file];
  });
  return unlike.flat();
}

async function copyEntry(from: string, to: string, file: string) {
  const source = join(from, file);
  const target = join(to, file);
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    const linked = await readlink(source);
    const inside = isAbsolute(linked) ? relative(from, linked) : "..";
    await (isAbsolute(linked)
      ? symlink(
          inside.startsWith("..") || isAbsolute(inside)
            ? linked
            : join(to, inside),
          target,
          "junction",
        )
      : symlink(linked, target));
    return;
  }
  if (!info.isFile()) return;
  await copyFile(
    source,
    target,
    constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
  );
  await utimes(target, info.atime, info.mtime);
}

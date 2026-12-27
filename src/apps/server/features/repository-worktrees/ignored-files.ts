import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readlink,
  stat,
  symlink,
  utimes,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  fullListing,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";

export async function copyIgnoredFiles(
  git: GitCommandRunner,
  from: string,
  to: string,
) {
  const folders = new Map([[".", Promise.resolve(true)]]);
  const openFolder = (folder: string): Promise<boolean> => {
    const opened = folders.get(folder) ?? createFolder(folder);
    folders.set(folder, opened);
    return opened;
  };
  const createFolder = async (folder: string) => {
    if (!(await openFolder(dirname(folder)))) return false;
    const path = join(to, folder);
    return mkdir(path).then(
      () => true,
      () =>
        lstat(path).then(
          (found) => found.isDirectory(),
          () => false,
        ),
    );
  };
  const copied = await mapConcurrently(
    await listIgnoredFiles(git, from),
    async (file) =>
      (await openFolder(dirname(file))) &&
      copyEntry(from, to, file).then(
        () => true,
        (error: NodeJS.ErrnoException) => error.code === "EEXIST",
      ),
  );
  return copied.filter((done) => !done).length;
}

async function listIgnoredFiles(git: GitCommandRunner, directory: string) {
  const output = await runRepositoryGit(
    git,
    directory,
    ["ls-files", "-z", "--others", "--ignored", "--exclude-standard"],
    fullListing,
  );
  return output
    .split("\0")
    .filter((entry) => entry !== "" && !entry.endsWith("/"));
}

export async function filesUnlike(
  original: string,
  copy: string,
  files: readonly string[],
) {
  const unlike = await mapConcurrently(files, async (file) =>
    (await isCopy(original, copy, file).catch(() => false)) ? [] : [file],
  );
  return unlike.flat();
}

async function isCopy(original: string, copy: string, file: string) {
  const [before, now] = await Promise.all([
    lstat(join(original, file)),
    lstat(join(copy, file)),
  ]);
  if (before.isSymbolicLink() && now.isSymbolicLink()) {
    const [linked, target] = await Promise.all([
      readlink(join(original, file)),
      readlink(join(copy, file)),
    ]);
    const expected = copiedLink(original, copy, linked);
    return isAbsolute(expected)
      ? resolve(expected) === resolve(target)
      : expected === target;
  }
  return (
    before.isFile() &&
    now.isFile() &&
    before.size === now.size &&
    Math.abs(before.mtimeMs - now.mtimeMs) < 1
  );
}

async function copyEntry(from: string, to: string, file: string) {
  const source = join(from, file);
  const target = join(to, file);
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    const linksFolder = await stat(source).then(
      (linked) => linked.isDirectory(),
      () => false,
    );
    const link = copiedLink(from, to, await readlink(source));
    const folderLink = isAbsolute(link) ? "junction" : "dir";
    await symlink(link, target, linksFolder ? folderLink : "file");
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

function copiedLink(from: string, to: string, link: string) {
  if (!isAbsolute(link)) return link;
  const inside = relative(from, link);
  return inside.startsWith("..") || isAbsolute(inside)
    ? link
    : join(to, inside);
}

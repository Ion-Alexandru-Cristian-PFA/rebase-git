import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readlink,
  stat,
  symlink,
  unlink,
  utimes,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  fullListing,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";

const copiedTimePrecision = 0.01;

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
      copyEntry(from, to, file).catch(
        (error: NodeJS.ErrnoException) => error.code === "EEXIST",
      ),
  );
  return copied.filter((done) => !done).length;
}

export async function listIgnoredFiles(
  git: GitCommandRunner,
  directory: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "status",
      "--porcelain",
      "-z",
      "--no-renames",
      "--untracked-files=all",
      "--ignored=matching",
      "--ignore-submodules=all",
    ],
    fullListing,
  );
  const ignored = output
    .split("\0")
    .flatMap((entry) => (entry.startsWith("!! ") ? [entry.slice(3)] : []));
  const files = ignored.filter((entry) => !entry.endsWith("/"));
  let folders: string[] = [];
  for (const entry of ignored.filter((entry) => entry.endsWith("/"))) {
    const path = entry.slice(0, -1);
    const linked = await lstat(join(directory, path)).then(
      (found) => found.isSymbolicLink(),
      () => false,
    );
    (linked ? files : folders).push(path);
  }
  while (folders.length > 0) {
    const listed = await mapConcurrently(folders, (folder) =>
      listFolder(directory, folder),
    );
    const children = listed.flat();
    folders = children.filter((child) => child.folder).map(({ path }) => path);
    for (const { path, folder } of children) if (!folder) files.push(path);
  }
  return files;
}

export async function removeIgnoredLinks(
  git: GitCommandRunner,
  directory: string,
) {
  await mapConcurrently(
    await listIgnoredFiles(git, directory),
    async (file) => {
      const path = join(directory, file);
      if ((await lstat(path)).isSymbolicLink()) await unlink(path);
    },
  );
}

async function listFolder(directory: string, folder: string) {
  try {
    const children = await readdir(join(directory, folder), {
      withFileTypes: true,
    });
    if (children.some(({ name }) => name === ".git")) return [];
    return children.map((child) => ({
      path: `${folder}/${child.name}`,
      folder: child.isDirectory(),
    }));
  } catch {
    return [{ path: folder, folder: false }];
  }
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
    Math.abs(before.mtime.getTime() - now.mtimeMs) < copiedTimePrecision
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
    return true;
  }
  if (!info.isFile()) return !info.isDirectory();
  await copyFile(
    source,
    target,
    constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
  );
  await utimes(target, info.atime, info.mtime);
  return true;
}

function copiedLink(from: string, to: string, link: string) {
  if (!isAbsolute(link)) return link;
  const inside = relative(from, link);
  return inside.startsWith("..") || isAbsolute(inside)
    ? link
    : join(to, inside);
}

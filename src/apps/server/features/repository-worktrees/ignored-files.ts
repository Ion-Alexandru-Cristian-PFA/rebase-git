import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  stat,
  symlink,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  fullListing,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";

type LinkType = "dir" | "file" | "junction";
type Purpose = "copying" | "removing";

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
  const copyTimes = new Map<string, number>();
  const copied = await mapConcurrently(
    await listFiles(git, from, "copying"),
    async (file) => {
      if (!(await openFolder(dirname(file)))) return false;
      try {
        const copy = await copyEntry(from, to, file);
        if (copy?.isFile()) copyTimes.set(file, copy.ctimeMs);
        return copy !== undefined;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EEXIST";
      }
    },
  );
  await saveCopyTimes(git, to, copyTimes).catch(() => undefined);
  return copied.filter((done) => !done).length;
}

async function saveCopyTimes(
  git: GitCommandRunner,
  directory: string,
  times: ReadonlyMap<string, number>,
) {
  await writeFile(
    await copyTimesFile(git, directory),
    JSON.stringify([...times]),
  );
}

async function readCopyTimes(
  git: GitCommandRunner,
  directory: string,
): Promise<ReadonlyMap<string, number>> {
  const saved = await readFile(await copyTimesFile(git, directory), "utf8");
  return new Map(JSON.parse(saved) as [string, number][]);
}

async function copyTimesFile(git: GitCommandRunner, directory: string) {
  const output = await runRepositoryGit(git, directory, [
    "rev-parse",
    "--absolute-git-dir",
  ]);
  return join(output.replace(/\r?\n$/, ""), "rebase-copy-times");
}

export function listIgnoredFiles(git: GitCommandRunner, directory: string) {
  return listFiles(git, directory, "removing");
}

async function listFiles(
  git: GitCommandRunner,
  directory: string,
  purpose: Purpose,
  codes: readonly string[] = ["!!"],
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
  const entries = output
    .split("\0")
    .filter((entry) => codes.includes(entry.slice(0, 2)))
    .map((entry) => entry.slice(3));
  const linkAt = linkFinder(directory);
  const files = new Set<string>();
  let folders: string[] = [];
  await mapConcurrently(entries, async (entry) => {
    const path = entry.replace(/\/$/, "");
    const link = await linkAt(path);
    if (link !== undefined) {
      if (link === path || purpose === "removing") files.add(link);
    } else if (path === entry) files.add(path);
    else folders.push(path);
  });
  while (folders.length > 0) {
    const listed = await mapConcurrently(folders, (folder) =>
      listFolder(directory, folder, purpose),
    );
    const children = listed.flat();
    folders = children.filter((child) => child.folder).map(({ path }) => path);
    for (const { path, folder } of children) if (!folder) files.add(path);
  }
  return [...files].sort();
}

function linkFinder(directory: string) {
  const links = new Map<string, Promise<string | undefined>>([
    [".", Promise.resolve(undefined)],
  ]);
  const linkAt = (path: string): Promise<string | undefined> => {
    const link = links.get(path) ?? findLink(path);
    links.set(path, link);
    return link;
  };
  const findLink = async (path: string) =>
    (await linkAt(dirname(path))) ??
    (await lstat(join(directory, path)).then(
      (found) => (found.isSymbolicLink() ? path : undefined),
      () => undefined,
    ));
  return linkAt;
}

export async function withoutLinks(
  git: GitCommandRunner,
  directory: string,
  { untracked }: { readonly untracked: boolean },
  remove: () => Promise<void>,
) {
  const files = await listFiles(
    git,
    directory,
    "removing",
    untracked ? ["!!", "??"] : ["!!"],
  );
  const entries = await mapConcurrently(files, async (file) => {
    const path = join(directory, file);
    if (!(await lstat(path)).isSymbolicLink()) return [];
    const link = await readlink(path);
    return [{ path, link, type: await linkType(path, link) }];
  });
  const links = entries.flat();
  try {
    for (const { path } of links) await unlink(path);
    await remove();
  } catch (error) {
    for (const { path, link, type } of links)
      await symlink(link, path, type).catch(() => undefined);
    throw error;
  }
}

async function listFolder(directory: string, folder: string, purpose: Purpose) {
  try {
    const children = await readdir(join(directory, folder), {
      withFileTypes: true,
    });
    if (purpose === "copying" && children.some(({ name }) => name === ".git"))
      return [];
    return children.map((child) => ({
      path: `${folder}/${child.name}`,
      folder: child.isDirectory(),
    }));
  } catch {
    return [{ path: folder, folder: false }];
  }
}

export async function filesUnlike(
  git: GitCommandRunner,
  original: string,
  copy: string,
  files: readonly string[],
) {
  const copyTimes = await readCopyTimes(git, copy).catch(
    () => new Map<string, number>(),
  );
  const unlike = await mapConcurrently(files, async (file) =>
    (await isCopy(original, copy, file, copyTimes.get(file)).catch(() => false))
      ? []
      : [file],
  );
  return unlike.flat();
}

async function isCopy(
  original: string,
  copy: string,
  file: string,
  copyTime: number | undefined,
) {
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
    now.ctimeMs === copyTime &&
    Math.abs(before.mtimeMs - now.mtimeMs) < 1
  );
}

async function copyEntry(from: string, to: string, file: string) {
  const source = join(from, file);
  const target = join(to, file);
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    const link = copiedLink(from, to, await readlink(source));
    await symlink(link, target, await linkType(source, link));
    return lstat(target);
  }
  if (!info.isFile()) return info.isDirectory() ? undefined : info;
  await copyFile(
    source,
    target,
    constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
  );
  await utimes(target, info.atime, info.mtime);
  return lstat(target);
}

async function linkType(path: string, link: string): Promise<LinkType> {
  const linksFolder = await stat(path).then(
    (linked) => linked.isDirectory(),
    () => false,
  );
  if (!linksFolder) return "file";
  return isAbsolute(link) ? "junction" : "dir";
}

function copiedLink(from: string, to: string, link: string) {
  if (!isAbsolute(link)) return link;
  const inside = relative(from, link);
  return inside.startsWith("..") || isAbsolute(inside)
    ? link
    : join(to, inside);
}

import { lstat } from "node:fs/promises";
import {
  fullListing,
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { isMissingPath } from "#server/error-inspection.ts";
import { folderEntries } from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import {
  type CommitParents,
  commitLines,
  operationError,
} from "#server/features/repository-operations/operation-outcome.ts";

type WrittenFiles = ReadonlyMap<string, string>;

const rawFiles = ["--raw", "-z", "--no-abbrev", "--no-renames"];

export async function filesOfMerge(
  git: GitCommandRunner,
  directory: string,
  { head, base, source }: Readonly<Record<"head" | "base" | "source", string>>,
): Promise<WrittenFiles> {
  const [missing, changed] = await Promise.all([
    readFiles(git, directory, ["diff", "--diff-filter=A", head, source]),
    base === head
      ? undefined
      : readFiles(git, directory, ["diff", "--diff-filter=d", base, source]),
  ]);
  return changed === undefined
    ? missing
    : new Map([...missing].filter(([path]) => changed.has(path)));
}

export async function filesOfRebase(
  git: GitCommandRunner,
  directory: string,
  head: string,
  onto: string,
  planned: readonly string[] | undefined,
): Promise<WrittenFiles> {
  const [missing, replayed] = await Promise.all([
    readFiles(git, directory, ["diff", "--diff-filter=A", head, onto]),
    planned === undefined
      ? readFiles(git, directory, [
          "log",
          "--format=",
          "--diff-filter=d",
          `${onto}..${head}`,
        ])
      : filesOfCommits(git, directory, {
          commits: planned.map((commit) => [commit]),
          mainline: null,
          direction: "apply",
        }),
  ]);
  return new Map([...missing, ...replayed]);
}

export async function filesOfCommits(
  git: GitCommandRunner,
  directory: string,
  {
    commits,
    mainline,
    direction,
  }: {
    readonly commits: readonly CommitParents[];
    readonly mainline: number | null;
    readonly direction: "apply" | "revert";
  },
): Promise<WrittenFiles> {
  if (commits.length === 0) return new Map();
  return readFiles(
    git,
    directory,
    [
      "diff-tree",
      "--stdin",
      "--root",
      "--no-commit-id",
      "-r",
      "--diff-filter=d",
      ...(direction === "revert" ? ["-R"] : []),
    ],
    {
      input: commitLines(
        commits.map(([commit, ...parents]) =>
          mainline !== null && parents.length > 1
            ? `${commit} ${parents[mainline - 1]}`
            : commit,
        ),
      ),
    },
  );
}

export function filesOfReset(
  git: GitCommandRunner,
  directory: string,
  target: string | null,
): Promise<WrittenFiles> {
  return readFiles(git, directory, [
    "diff",
    "--cached",
    "-R",
    "--diff-filter=A",
    ...(target === null ? [] : [target]),
  ]);
}

export async function requireAutostashKeepsFiles(
  git: GitCommandRunner,
  directory: string,
) {
  const missing = await readFiles(git, directory, ["diff", "--diff-filter=D"]);
  refuseOverwrite(await blockersOf(directory, [...missing]));
}

export async function requireUntrackedFilesKept(
  git: GitCommandRunner,
  directory: string,
  written: WrittenFiles,
) {
  if (written.size === 0) return;
  const [index, ignoreCase] = await Promise.all([
    runRepositoryGit(git, directory, ["ls-files", "-z"], {
      ...fullListing,
      outputEncoding: "latin1",
    }),
    runRepositoryGit(
      git,
      directory,
      ["config", "--type=bool", "--get", "core.ignoreCase"],
      { exitCodes: [0, 1] },
    ),
  ]);
  const identity = (path: string) =>
    ignoreCase.trim() === "true" ? decoded(path).toLowerCase() : path;
  const tracked = new Set(index.split("\0").map(identity));
  const inTheWay = await blockersOf(
    directory,
    [...written].filter(([path]) => !tracked.has(identity(path))),
  );
  refuseOverwrite(inTheWay.filter((path) => !tracked.has(identity(path))));
}

function refuseOverwrite(blockers: readonly string[]) {
  const paths = [...new Set(blockers)].map(decoded);
  const [first] = paths;
  if (first === undefined) return;
  throw {
    ...operationError(
      "WouldOverwrite",
      `${first} is not in Git and would be overwritten. Move it first.`,
    ),
    paths: paths.slice(0, 100),
  };
}

async function blockersOf(
  directory: string,
  written: readonly (readonly [path: string, mode: string])[],
) {
  const folders = new Map<string, Promise<Occupant>>();
  const folderAt = (path: string) => {
    const known = folders.get(path);
    if (known !== undefined) return known;
    const found = occupantOf(path);
    folders.set(path, found);
    return found;
  };
  const occupantOf = async (path: string): Promise<Occupant> => {
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? null : await folderAt(path.slice(0, slash));
    return parent === null || parent.kind === "folder"
      ? readOccupant(directory, path)
      : parent;
  };
  const blockers = await changeIo(() =>
    mapConcurrently(written, async ([path, mode]) => {
      const found = await occupantOf(path);
      if (found.kind === "missing") return [];
      if (found.kind === "file") return [found.path];
      if (mode === "160000") return [];
      const name = decoded(path);
      if (encoded(name) !== path) return [path];
      return (await folderEntries(directory, name)).flatMap((entry) =>
        entry.folder ? [] : [encoded(entry.path)],
      );
    }),
  );
  return blockers.flat();
}

interface Occupant {
  readonly kind: "missing" | "folder" | "file";
  readonly path: string;
}

async function readOccupant(
  directory: string,
  path: string,
): Promise<Occupant> {
  const name = Buffer.from(path, "latin1");
  const info = await lstat(
    Buffer.concat([Buffer.from(`${directory}/`), name]),
  ).catch((error: unknown) => {
    if (isMissingPath(error)) return null;
    throw error;
  });
  if (info === null) return { kind: "missing", path };
  return { kind: info.isDirectory() ? "folder" : "file", path };
}

function decoded(path: string) {
  return Buffer.from(path, "latin1").toString("utf8");
}

function encoded(path: string) {
  return Buffer.from(path, "utf8").toString("latin1");
}

async function readFiles(
  git: GitCommandRunner,
  directory: string,
  [command = "", ...args]: readonly string[],
  options: GitCommandOptions = {},
): Promise<WrittenFiles> {
  const fields = (
    await runRepositoryGit(git, directory, [command, ...rawFiles, ...args], {
      ...fullListing,
      ...options,
      outputEncoding: "latin1",
    })
  ).split("\0");
  const files = new Map<string, string>();
  for (let index = 0; index + 1 < fields.length; index += 2)
    files.set(fields[index + 1] ?? "", fields[index]?.split(" ")[1] ?? "");
  return files;
}

import { lstat } from "node:fs/promises";
import {
  fullListing,
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { isMissingPath } from "#server/error-inspection.ts";
import {
  blockingPaths,
  parentFolders,
} from "#server/features/repository-changes/git/blocking-files.ts";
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
  target: string,
): Promise<WrittenFiles> {
  return readFiles(git, directory, [
    "diff",
    "--cached",
    "-R",
    "--diff-filter=A",
    target,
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
  const blockers = await changeIo(() =>
    mapConcurrently(written, ([path, mode]) =>
      blockersOfPath(directory, path, mode),
    ),
  );
  return blockers.flat();
}

async function blockersOfPath(directory: string, path: string, mode: string) {
  const name = decoded(path);
  if (encoded(name) === path)
    return (await blockingPaths(directory, name, mode)).map(encoded);
  for (const part of [...parentFolders(path), path]) {
    const info = await lstat(
      Buffer.concat([
        Buffer.from(`${directory}/`),
        Buffer.from(part, "latin1"),
      ]),
    ).catch((error: unknown) => {
      if (isMissingPath(error)) return null;
      throw error;
    });
    if (info === null) return [];
    if (!info.isDirectory() || part === path) return [part];
  }
  return [];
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

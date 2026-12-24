import {
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { blockingPaths } from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import {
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
): Promise<WrittenFiles> {
  const [missing, replayed] = await Promise.all([
    readFiles(git, directory, ["diff", "--diff-filter=A", head, onto]),
    readFiles(git, directory, [
      "log",
      "--format=",
      "--diff-filter=d",
      `${onto}..${head}`,
    ]),
  ]);
  return new Map([...missing, ...replayed]);
}

export function filesOfCommits(
  git: GitCommandRunner,
  directory: string,
  commits: readonly string[],
  direction: "apply" | "revert",
): Promise<WrittenFiles> {
  return readFiles(
    git,
    directory,
    [
      "diff-tree",
      "--stdin",
      "--root",
      "--no-commit-id",
      "-r",
      "-m",
      "--diff-filter=d",
      ...(direction === "revert" ? ["-R"] : []),
    ],
    { input: commitLines(commits) },
  );
}

export async function requireIgnoredFilesKept(
  git: GitCommandRunner,
  directory: string,
  written: WrittenFiles,
) {
  const inTheWay = (
    await changeIo(() =>
      mapConcurrently([...written], ([path, mode]) =>
        blockingPaths(directory, path, mode),
      ),
    )
  ).flat();
  if (inTheWay.length === 0) return;
  const ignored = await runRepositoryGit(
    git,
    directory,
    ["check-ignore", "-z", "--stdin"],
    {
      exitCodes: [0, 1],
      input: inTheWay.map((path) => `./${path}\0`).join(""),
      literalPathspecs: false,
    },
  );
  const paths = ignored
    .split("\0")
    .filter(Boolean)
    .map((path) => path.slice(2));
  const [first] = paths;
  if (first === undefined) return;
  throw {
    ...operationError(
      "WouldOverwrite",
      `Git ignores ${first}, so it would be overwritten. Move it first.`,
    ),
    paths: paths.slice(0, 100),
  };
}

async function readFiles(
  git: GitCommandRunner,
  directory: string,
  [command = "", ...args]: readonly string[],
  options: GitCommandOptions = {},
): Promise<WrittenFiles> {
  const fields = (
    await runRepositoryGit(git, directory, [command, ...rawFiles, ...args], {
      ...options,
      maxOutputBytes: 64 * 1_048_576,
    })
  ).split("\0");
  const files = new Map<string, string>();
  for (let index = 0; index + 1 < fields.length; index += 2)
    files.set(fields[index + 1] ?? "", fields[index]?.split(" ")[1] ?? "");
  return files;
}

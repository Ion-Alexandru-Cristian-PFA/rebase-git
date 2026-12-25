import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type ChangedFile,
  type ChangesScope,
  changesFailed,
  type RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  fullListing,
  type GitCommandRunner,
  runRepositoryGit,
  runRepositoryGitOutput,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  worktreeIdentities,
  worktreeLineCounts,
} from "#server/features/repository-changes/git/change-files.ts";
import {
  largeFilePaths,
  markLargeFile,
} from "#server/features/repository-lfs/git-lfs.ts";
import { readTaken } from "#server/repository/amend-record.ts";
import { fingerprint } from "#server/repository/comparison/fingerprint.ts";
import { lineCounts } from "#server/repository/comparison/line-counts.ts";
import { submodulesDuringMerge } from "#server/repository/operation-files.ts";
import { unlessMissing } from "#server/repository/operation-inspection.ts";
import {
  readHead,
  readHeadAndIndexPath,
} from "#server/repository/read-head.ts";

export async function readChanges(git: GitCommandRunner, scope: ChangesScope) {
  const directory = scope.worktreePath;
  const { head, indexPath } = await readHeadAndIndexPath(git, directory);
  const [base, mergeResult, squashed] = await Promise.all([
    comparisonBase(git, directory, head, scope.amend),
    unlessMissing(
      stat(join(dirname(indexPath), "AUTO_MERGE")),
      "Could not read the merge result.",
    ),
    unlessMissing(
      readFile(join(dirname(indexPath), "SQUASH_MSG"), "utf8"),
      "Could not read the prepared message.",
    ),
  ]);
  const listing = {
    ...fullListing,
    ...submodulesDuringMerge(mergeResult !== null),
  };
  const [listed, stagedDiff, index, message] = await Promise.all([
    runRepositoryGit(
      git,
      directory,
      [
        "status",
        "--porcelain=v1",
        "--branch",
        "--no-ahead-behind",
        "--no-renames",
        "-z",
        "--untracked-files=all",
      ],
      listing,
    ),
    runRepositoryGitOutput(
      git,
      directory,
      [
        "diff",
        "--cached",
        "--ignore-submodules=none",
        "--find-renames",
        `-l${renameLimit}`,
        "--raw",
        "--numstat",
        "-z",
        base,
      ],
      fullListing,
    ),
    indexIdentity(indexPath),
    scope.amend && head !== null
      ? runRepositoryGit(git, directory, [
          "log",
          "-1",
          "--no-show-signature",
          "--format=%B",
          head,
        ])
      : "",
  ]);
  const branchEnd = listed.indexOf("\0");
  const checkout = checkedOutRef(listed.slice(0, branchEnd)) ?? head ?? "";
  const status = listed.slice(branchEnd + 1);
  const taken = await readTaken(indexPath, head);
  const records = status
    .split("\0")
    .filter((record) => record.length > 0)
    .map((record) => ({ xy: record.slice(0, 2), path: record.slice(3) }))
    .filter(({ xy }) => xy[1] !== " " || conflicted(xy));
  const untracked = records.flatMap(({ xy, path }) =>
    xy === "??" ? [path] : [],
  );
  const staged = stagedFiles(stagedDiff.stdout);
  const paths = [
    ...new Set([
      ...records.map(({ path }) => path),
      ...staged.flatMap((file) =>
        file.previousPath === null
          ? [file.path]
          : [file.path, file.previousPath],
      ),
    ]),
  ];
  const [unstagedLines, untrackedLines, identities, large] = await Promise.all([
    records.some(({ xy }) => xy !== "??")
      ? runRepositoryGit(
          git,
          directory,
          ["diff", "--numstat", "--no-renames", "-z"],
          listing,
        )
      : "",
    worktreeLineCounts(directory, untracked.slice(0, countedUntrackedLimit)),
    worktreeIdentities(directory, paths),
    largeFilePaths(git, directory, paths),
  ]);
  const counted = new Map([
    ...lineCounts(unstagedLines),
    ...untracked.map(
      (path, index) => [path, untrackedLines[index] ?? null] as const,
    ),
  ]);
  const unstaged = records.map(
    ({ xy, path }): Omit<ChangedFile, "lfs"> =>
      conflicted(xy)
        ? { path, previousPath: null, status: "U", lines: null }
        : {
            path,
            previousPath: null,
            status: fileStatus(xy[1]),
            lines: counted.get(path) ?? null,
          },
  );
  return {
    snapshot: {
      head,
      checkout,
      message: message.trimEnd(),
      prepared: staged.length === 0 ? null : preparedMessage(squashed),
      revision: fingerprint(
        head ?? "",
        checkout,
        index,
        status,
        base,
        identities.join("\0"),
      ),
      unstaged: unstaged.map((file) => markLargeFile(file, large)),
      staged: staged.map((file) => markLargeFile(file, large)),
      renamesLimited: stagedDiff.stderr.includes(
        "rename detection was skipped",
      ),
      amending: taken.size > 0,
    } satisfies RepositoryChanges,
    base,
    taken,
    files: { paths, identities },
  };
}

function checkedOutRef(header: string) {
  if (header === "## HEAD (no branch)") return undefined;
  const branch = header
    .replace(/^## (?:No commits yet on )?/, "")
    .split("...", 1)[0];
  return `refs/heads/${branch}`;
}

export async function readComparisonBase(
  git: GitCommandRunner,
  scope: ChangesScope,
) {
  const directory = scope.worktreePath;
  const head = await readHead(git, directory);
  return comparisonBase(git, directory, head, scope.amend);
}

function preparedMessage(message: string | null) {
  if (message === null || message.length <= preparedMessageLimit)
    return message?.trimEnd() ?? null;
  return message.slice(0, message.lastIndexOf("\n", preparedMessageLimit));
}

function indexIdentity(indexPath: string) {
  return changeIo(async () => {
    const info = await stat(indexPath, { bigint: true }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    });
    return info === null
      ? "missing"
      : `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
  });
}

async function comparisonBase(
  git: GitCommandRunner,
  directory: string,
  head: string | null,
  amend: boolean,
) {
  if (amend && head === null)
    throw changesFailed("Unsupported", "There is no commit to amend.");
  if (head !== null && !amend) return head;
  if (head !== null) {
    const parents = (
      await runRepositoryGit(git, directory, [
        "rev-list",
        "--parents",
        "-n",
        "1",
        head,
      ])
    )
      .trim()
      .split(" ");
    if (parents[1]) return parents[1];
  }
  return (
    await runRepositoryGit(
      git,
      directory,
      ["hash-object", "-w", "-t", "tree", "--stdin"],
      { input: "" },
    )
  ).trim();
}
const renameLimit = 1000;
const countedUntrackedLimit = 1000;
const preparedMessageLimit = 28_000;

function stagedFiles(output: string) {
  const fields = output.split("\0");
  const files: Omit<ChangedFile, "lines" | "lfs">[] = [];
  let i = 0;
  while (fields[i]?.startsWith(":")) {
    const status = fields[i++]?.split(" ").at(-1) ?? "";
    const first = fields[i++];
    const renamed = status.startsWith("R");
    const path = renamed ? fields[i++] : first;
    if (path)
      files.push({
        path,
        previousPath: renamed ? (first ?? null) : null,
        status: renamed ? "R" : fileStatus(status),
      });
  }
  const counted = lineCounts(fields.slice(i).join("\0"));
  return files.map(
    (file): Omit<ChangedFile, "lfs"> => ({
      ...file,
      lines: counted.get(file.path) ?? null,
    }),
  );
}

export function conflicted(xy: string) {
  return xy.includes("U") || xy === "AA" || xy === "DD";
}

function fileStatus(status: string | undefined): ChangedFile["status"] {
  return status === "A" ||
    status === "D" ||
    status === "T" ||
    status === "U" ||
    status === "?"
    ? status
    : "M";
}

import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type { RepositoryWorktree } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { WorktreeChanged } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  fullListing,
  type GitCommandRunner,
  runRepositoryGit,
  streamRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  mapConcurrently,
  worktreeIdentities,
} from "#server/features/repository-changes/git/change-files.ts";
import { conflicted } from "#server/features/repository-changes/git/read-changes.ts";
import { filesUnlike } from "#server/features/repository-worktrees/ignored-files.ts";
import {
  contentIdentity,
  fingerprint,
} from "#server/repository/comparison/fingerprint.ts";
import { parseWorktreeStatus } from "#server/repository/repository-operation.ts";

export async function countChanges(git: GitCommandRunner, directory: string) {
  const output = streamRepositoryGit(
    git,
    directory,
    [
      "-c",
      "status.renames=true",
      "status",
      "--porcelain",
      "-z",
      "--find-renames",
      "--untracked-files=all",
    ],
    { timeoutMilliseconds: fullListing.timeoutMilliseconds },
  );
  const codesIn = statusCodeReader();
  let unstaged = 0;
  let staged = 0;
  for await (const chunk of output)
    for (const xy of codesIn(chunk)) {
      if (xy[1] === "R") unstaged += 2;
      else if (xy[1] !== " ") unstaged++;
      if (xy[0] !== " " && xy[0] !== "?" && !conflicted(xy)) staged++;
    }
  return { unstaged, staged };
}

function statusCodeReader() {
  let rest = "";
  let previousName = false;
  return (chunk: string) => {
    const codes: string[] = [];
    const text = rest + chunk;
    let start = 0;
    let end = text.indexOf("\0");
    while (end >= 0) {
      const code = text.slice(start, start + 2);
      if (!previousName) codes.push(code);
      previousName = !previousName && code.includes("R");
      start = end + 1;
      end = text.indexOf("\0", start);
    }
    rest = text.slice(start);
    return codes;
  };
}

export async function confirmRemoval(
  git: GitCommandRunner,
  worktree: RepositoryWorktree,
  main: string | undefined,
  confirmation: string | undefined,
) {
  const { path, head } = worktree;
  if (worktree.missing) {
    if (confirmation === undefined)
      throw repositoryRejected("GitFailed", "The worktree folder is missing.");
    return { force: false };
  }
  const status = await runRepositoryGit(git, path, [
    "status",
    "--porcelain=v2",
    "-z",
    "--no-renames",
    "--untracked-files=all",
    "--ignored=traditional",
    "--ignore-submodules=none",
  ]);
  const paths = new Set(
    parseWorktreeStatus(status).status.map((entry) => entry.slice(3)),
  );
  const ignored: string[] = [];
  for (const entry of status.split("\0")) {
    if (
      ((entry.startsWith("? ") || entry.startsWith("! ")) &&
        entry.endsWith("/")) ||
      /^[1u] .. S.(?:M|.U)/.test(entry)
    )
      throw repositoryRejected(
        "GitFailed",
        "Move or save changes in the nested repository first.",
      );
    if (entry.startsWith("? ")) paths.add(entry.slice(2));
    if (entry.startsWith("! ")) ignored.push(entry.slice(2));
  }
  const files = [...paths];
  const unlike =
    main === undefined ? ignored : await filesUnlike(main, path, ignored);
  if (confirmation === "automatic") {
    if (files.length + unlike.length > 0)
      throw repositoryRejected("Busy", "The worktree has local changes.");
    return { force: false };
  }
  const ignoredFiles = await worktreeIdentities(path, unlike);
  const contents = await changeIo(() =>
    mapConcurrently(files, (file) => contentIdentity(path, file)),
  );
  const current = fingerprint(
    path,
    head.branch ?? "",
    head.commit,
    status,
    contents.join("\0"),
    ignoredFiles.join("\0"),
  );
  if (confirmation !== current)
    throw {
      _tag: "WorktreeChanged",
      uncommitted: filesToLose(files),
      ignored: filesToLose(await groupIgnored(git, path, unlike)),
      fingerprint: current,
    } satisfies WorktreeChanged;
  return { force: files.length > 0 };
}

async function groupIgnored(
  git: GitCommandRunner,
  directory: string,
  files: readonly string[],
) {
  const output = await runRepositoryGit(git, directory, [
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
  ]);
  const folders = new Set(output.split("\0"));
  const groupOf = (file: string) => {
    for (
      let end = file.indexOf("/");
      end >= 0;
      end = file.indexOf("/", end + 1)
    )
      if (folders.has(file.slice(0, end + 1))) return file.slice(0, end + 1);
    return file;
  };
  return [...new Set(files.map(groupOf))];
}

const listedLosses = 1_000;

function filesToLose(files: readonly string[]) {
  return { paths: files.slice(0, listedLosses), count: files.length };
}

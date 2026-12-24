import {
  type HeadMoved,
  type ReadRepositoryReflog,
  type ReflogRef,
  RepositoryReflogApi,
  type ResetDiscardsChanges,
  type ResetToCommit,
} from "#contracts/repository-reflog/repository-reflog.contract.ts";
import type { RefMissing } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
  uninterruptible,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import {
  blockingPaths,
  hiddenFiles,
} from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { mapConcurrently } from "#server/features/repository-changes/git/change-files.ts";
import {
  leavingCommits,
  readCheckedOut,
} from "#server/features/repository-operations/moved-head.ts";
import {
  groupReflog,
  parseReflog,
} from "#server/features/repository-reflog/reflog-entries.ts";
import { readRefTarget } from "#server/features/repository-refs/git/ref-git.ts";
import {
  contentIdentity,
  fingerprint,
} from "#server/repository/comparison/fingerprint.ts";
import {
  atRebaseEditStop,
  type RepositoryWritePolicy,
} from "#server/repository/repository-coordination.ts";
import { parseWorktreeStatus } from "#server/repository/repository-operation.ts";

const maximumEntries = 2_000;
const listedDiscards = 20;
const lineFormat = "%H%x1f%gd%x1f%gs%x1f%s";

const resetPolicy: RepositoryWritePolicy = {
  name: "reset",
  locks: ["refs", "worktree"],
  duringOperation: atRebaseEditStop,
};

export function repositoryReflogFeature(
  dependencies: RepositoryDependencies,
): EnvironmentFeature {
  const { command, query } = repositoryRoutes(dependencies);
  return {
    routes: [
      query(RepositoryReflogApi.read, (input, git) => readReflog(git, input)),
      command(RepositoryReflogApi.reset, resetPolicy, (input, git) =>
        resetToCommit(git, input),
      ),
    ],
  };
}

async function readReflog(
  git: GitCommandRunner,
  { worktreePath, ref }: ReadRepositoryReflog,
) {
  const lines = parseReflog(await readReflogOutput(git, worktreePath, ref));
  const kept = lines.slice(0, maximumEntries);
  const orphaned = await readOrphaned(git, worktreePath, [
    ...new Set(kept.map((line) => line.oid)),
  ]);
  return {
    entries: groupReflog(lines, orphaned, maximumEntries),
    truncated: lines.length > maximumEntries,
  };
}

async function readReflogOutput(
  git: GitCommandRunner,
  directory: string,
  ref: ReflogRef,
) {
  try {
    return await runRepositoryGit(
      git,
      directory,
      [
        "reflog",
        "show",
        "--no-abbrev",
        "--date=unix",
        `--max-count=${maximumEntries + 1}`,
        `--format=${lineFormat}`,
        ref._tag === "Head" ? "HEAD" : `refs/heads/${ref.name}`,
      ],
      { maxOutputBytes: 8 * 1_048_576 },
    );
  } catch (error) {
    if (
      isGitFailed(error) &&
      /does not have any commits yet/i.test(error.detail)
    )
      return "";
    throw error;
  }
}

async function readOrphaned(
  git: GitCommandRunner,
  directory: string,
  oids: readonly string[],
) {
  if (oids.length === 0) return new Set<string>();
  const output = await runRepositoryGit(
    git,
    directory,
    ["rev-list", "--stdin", "--not", "--branches", "--remotes", "--tags"],
    { input: `${oids.join("\n")}\n`, maxOutputBytes: 64 * 1_048_576 },
  );
  const candidates = new Set(oids);
  return new Set(
    output
      .split("\n")
      .map((oid) => oid.trim())
      .filter((oid) => candidates.has(oid)),
  );
}

async function resetToCommit(git: GitCommandRunner, command: ResetToCommit) {
  const { worktreePath, branch, target, mode, expectedHead } = command;
  const head = await readCheckedOut(git, worktreePath);
  if (head.commit !== expectedHead || head.branch !== branch)
    throw { _tag: "HeadMoved", head: head.commit } satisfies HeadMoved;
  const commit = await readRefTarget(git, worktreePath, `${target}^{commit}`);
  if (commit === undefined)
    throw { _tag: "RefMissing", name: target } satisfies RefMissing;
  await requireConfirmed(git, command, commit);
  await uninterruptible(() =>
    runRepositoryGit(
      git,
      worktreePath,
      ["reset", `--${mode}`, "--quiet", commit],
      { timeoutMilliseconds: worktreeTimeoutMilliseconds },
    ),
  );
  return { head: commit };
}

async function requireConfirmed(
  git: GitCommandRunner,
  { worktreePath, branch, mode, expectedHead, discard }: ResetToCommit,
  target: string,
) {
  const leaving = await leavingCommits(
    git,
    worktreePath,
    { commit: expectedHead, branch },
    target,
  );
  const onlyHere = mode === "hard" ? leaving.onlyHere : 0;
  const { onUpstream } = leaving;
  const { paths, content } =
    mode === "hard"
      ? await readDiscardedEdits(git, worktreePath, target)
      : mode === "mixed"
        ? await readStagedOnly(git, worktreePath)
        : { paths: [], content: "" };
  if (paths.length === 0 && onlyHere === 0 && onUpstream === 0) return;
  const confirmed = fingerprint(
    mode,
    target,
    `${onlyHere} ${onUpstream}`,
    content,
  );
  if (discard === confirmed) return;
  throw {
    _tag: "ResetDiscardsChanges",
    paths: paths.slice(0, listedDiscards),
    count: paths.length,
    onlyHere,
    onUpstream,
    fingerprint: confirmed,
  } satisfies ResetDiscardsChanges;
}

async function readStagedOnly(git: GitCommandRunner, directory: string) {
  const read = (...args: string[]) =>
    runRepositoryGit(
      git,
      directory,
      ["diff", "--raw", "--no-abbrev", "--no-renames", "-z", ...args],
      {
        globalArguments: ["--no-optional-locks"],
        maxOutputBytes: 64 * 1_048_576,
      },
    );
  const [staged, unstaged, hidden] = await Promise.all([
    read("--cached"),
    read(),
    hiddenFiles(git, directory),
  ]);
  const edited = new Set([...rawChanges(unstaged).keys(), ...hidden]);
  const lost = [...rawChanges(staged)].filter(([path]) => edited.has(path));
  return {
    paths: lost.map(([path]) => path),
    content: lost.length === 0 ? "" : fingerprint(...lost.flat()),
  };
}

function rawChanges(output: string) {
  const fields = output.split("\0");
  const changes = new Map<string, string>();
  for (let index = 0; index + 1 < fields.length; index += 2)
    changes.set(fields[index + 1] ?? "", fields[index] ?? "");
  return changes;
}

async function readDiscardedEdits(
  git: GitCommandRunner,
  directory: string,
  target: string,
) {
  const read = (args: string[]) =>
    runRepositoryGit(git, directory, args, {
      globalArguments: ["--no-optional-locks"],
      maxOutputBytes: 64 * 1_048_576,
    });
  const [status, diff] = await Promise.all([
    read([
      "status",
      "--porcelain=v2",
      "-z",
      "--untracked-files=no",
      "--no-renames",
    ]),
    read([
      "diff",
      "-R",
      "--raw",
      "-z",
      "--no-renames",
      "--ignore-submodules=none",
      "--diff-filter=ADT",
      target,
      "--",
    ]),
  ]);
  const edited = new Set(
    parseWorktreeStatus(status).status.map((record) => record.slice(3)),
  );
  const writes: { path: string; mode: string }[] = [];
  const tracked = new Set<string>();
  const fields = diff.split("\0");
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [before, after] = fields[i]?.slice(1).split(" ") ?? [];
    const path = fields[i + 1];
    if (!path || !after) continue;
    if (before !== "000000") tracked.add(path);
    if (after !== "000000") writes.push({ path, mode: after });
  }
  const blockers = await changeIo(() =>
    mapConcurrently(writes, ({ path, mode }) =>
      blockingPaths(directory, path, mode),
    ),
  );
  for (const files of blockers)
    for (const file of files) if (!tracked.has(file)) edited.add(file);
  const paths = [...edited].sort();
  if (paths.length === 0) return { paths, content: "" };
  const contents = await changeIo(() =>
    mapConcurrently(paths, (path) => contentIdentity(directory, path)),
  );
  return {
    paths,
    content: fingerprint(status, paths.join("\0"), contents.join("\0")),
  };
}

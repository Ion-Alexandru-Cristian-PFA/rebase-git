import {
  FileHistoryApi,
  type FileHistoryEntry,
  type FileRevision,
  maximumFileHistory,
  type ReadFileHistory,
} from "#contracts/file-history/file-history.contract.ts";
import {
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
  runRepositoryGitOutput,
} from "#server/adapters/local-git/git-commands.ts";

const recordSeparator = "\x1e";
const fieldSeparator = "\x1f";
const headerFormat = ["%H", "%P", "%an", "%at", "%s"].join("%x1f");

export function fileHistoryFeature(
  dependencies: RepositoryDependencies,
): EnvironmentFeature {
  const { query } = repositoryRoutes(dependencies);
  return {
    routes: [
      query(FileHistoryApi.read, (input, git) => readFileHistory(git, input)),
    ],
  };
}

export async function readFileHistory(
  git: GitCommandRunner,
  { worktreePath, path, head, from, skip, limit }: ReadFileHistory,
) {
  if (head !== undefined && /^0+$/.test(head))
    return { entries: [], start: null, root: null, complete: true };
  const current = { oid: head ?? "HEAD", path };
  const newer =
    from === undefined
      ? new Set<string>()
      : await changesAfter(git, worktreePath, current, from.oid);
  if (newer !== undefined) {
    const end = Math.min(
      maximumFileHistory,
      skip + (Math.floor(newer.size / limit) + 1) * limit,
    );
    const page = await readPage(git, worktreePath, current, skip, end);
    const start = page.entries.find(({ oid }) => !newer.has(oid));
    if (from === undefined) return { ...page, start: null, root: null };
    if (
      start !== undefined &&
      (from.path === path ||
        (start.oid === from.oid && start.path === from.path))
    )
      return { ...page, start: start.oid, root: null };
  }
  const root = from ?? current;
  const page = await readPage(git, worktreePath, root, skip, skip + limit);
  return { ...page, start: page.entries[0]?.oid ?? null, root };
}

async function readPage(
  git: GitCommandRunner,
  worktreePath: string,
  { oid, path }: FileRevision,
  skip: number,
  end: number,
) {
  const entries = parseFileHistory(
    await readFileLog(git, worktreePath, oid, path, end),
  );
  return { entries: entries.slice(skip, end), complete: entries.length <= end };
}

async function changesAfter(
  git: GitCommandRunner,
  worktreePath: string,
  { oid, path }: FileRevision,
  from: string,
) {
  if (!(await contains(git, worktreePath, oid, from))) return undefined;
  const newer = parseFileHistory(
    await readFileLog(
      git,
      worktreePath,
      `${from}..${oid}`,
      path,
      maximumFileHistory,
      ["--raw"],
    ),
  );
  return newer.length < maximumFileHistory
    ? new Set(newer.map((entry) => entry.oid))
    : undefined;
}

async function contains(
  git: GitCommandRunner,
  worktreePath: string,
  head: string,
  oid: string,
) {
  const { exitCode } = await runRepositoryGitOutput(
    git,
    worktreePath,
    ["merge-base", "--is-ancestor", oid, head],
    { exitCodes: [0, 1] },
  );
  return exitCode === 0;
}

async function readFileLog(
  git: GitCommandRunner,
  worktreePath: string,
  revision: string,
  path: string,
  limit: number,
  details = ["--raw", "--numstat"],
) {
  try {
    return await runRepositoryGit(
      git,
      worktreePath,
      [
        "log",
        "--follow",
        "-M",
        "-z",
        ...details,
        "--diff-merges=first-parent",
        "--no-show-signature",
        "--no-ext-diff",
        "--no-textconv",
        `--format=${recordSeparator}${headerFormat}`,
        `--max-count=${limit + 1}`,
        revision,
        "--",
        path,
      ],
      {
        globalArguments: ["--no-replace-objects"],
        maxOutputBytes: 64 * 1_048_576,
        timeoutMilliseconds: 120_000,
      },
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

export function parseFileHistory(output: string): FileHistoryEntry[] {
  const entries: FileHistoryEntry[] = [];
  for (const record of output.split(recordSeparator)) {
    const end = record.indexOf("\0");
    if (end < 0) continue;
    const [oid, parents, author, authoredAt, subject] = record
      .slice(0, end)
      .split(fieldSeparator);
    const change = parseChange(record.slice(end + 1).replace(/^\n/, ""));
    if (
      oid === undefined ||
      parents === undefined ||
      author === undefined ||
      authoredAt === undefined ||
      subject === undefined ||
      change === undefined
    )
      continue;
    entries.push({
      oid,
      parentOid: parents.split(" ").find(Boolean) ?? null,
      subject: subject.slice(0, 1_024),
      author: author.slice(0, 256),
      authoredAt: Number.parseInt(authoredAt, 10) || 0,
      ...change,
    });
  }
  return entries;
}

function changeStatus(status: string): FileHistoryEntry["status"] {
  return status === "A" || status === "D" || status === "T" ? status : "M";
}

function parseChange(
  text: string,
):
  | Omit<
      FileHistoryEntry,
      "oid" | "parentOid" | "subject" | "author" | "authoredAt"
    >
  | undefined {
  const fields = text.split("\0");
  const raw = fields[0];
  if (raw === undefined || !raw.startsWith(":")) return undefined;
  const status = raw.slice(raw.lastIndexOf(" ") + 1, raw.lastIndexOf(" ") + 2);
  const renamed = status === "R" || status === "C";
  const first = fields[1];
  const path = renamed ? fields[2] : first;
  if (first === undefined || path === undefined) return undefined;
  const counts = fields[renamed ? 3 : 2]?.split("\t");
  const added = Number(counts?.[0]);
  const removed = Number(counts?.[1]);
  return {
    path,
    previousPath: renamed ? first : null,
    status: renamed ? "R" : changeStatus(status),
    lines:
      Number.isInteger(added) && Number.isInteger(removed)
        ? { added, removed }
        : null,
  };
}

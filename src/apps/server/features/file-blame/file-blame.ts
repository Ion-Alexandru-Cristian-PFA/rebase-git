import { lstat, readFile } from "node:fs/promises";
import {
  type BlameCommit,
  type BlameRange,
  type FileBlame,
  FileBlameApi,
  type LineTrace,
  type ReadFileBlame,
  type TraceLines,
  tracedLines,
  type UntracedFile,
} from "#contracts/file-blame/file-blame.contract.ts";
import {
  type EnvironmentFeature,
  type RepositoryDependencies,
  repositoryRoutes,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { safeChangePath } from "#server/features/repository-changes/git/change-files.ts";

const blameByteLimit = 1_000_000;
const groupHeader = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+) (\d+)(?: (\d+))?$/;
const uncommitted = /^0+$/;
const escapes: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
};

export function fileBlameFeature(
  dependencies: RepositoryDependencies,
): EnvironmentFeature {
  const { query } = repositoryRoutes(dependencies);
  return {
    routes: [
      query(FileBlameApi.read, (input, git) =>
        input.revision === null
          ? readWorkingFile(git, input)
          : readCommittedFile(git, input, input.revision),
      ),
      query(FileBlameApi.trace, (input, git) => traceLines(git, input)),
    ],
  };
}

async function readWorkingFile(
  git: GitCommandRunner,
  { worktreePath, path }: ReadFileBlame,
): Promise<FileBlame> {
  const rejected = await workingFileUnblamable(worktreePath, path);
  if (rejected !== null) return rejected;
  try {
    const { lines, ranges, commits, boundaries } = parseBlame(
      await blame(git, worktreePath, ["^HEAD", "--", path]),
    );
    const text = lines.join("\n");
    if (text.includes("\0")) return unblamable("binary");
    if (Buffer.byteLength(text) > blameByteLimit) return unblamable("large");
    return {
      _tag: "Blamed",
      text,
      ranges,
      commits: commits.filter(({ oid }) => !boundaries.has(oid)),
      untraced: commits
        .filter(({ oid }) => boundaries.has(oid))
        .map(
          (commit): UntracedFile => ({
            oid: commit.oid,
            path: commit.path,
          }),
        ),
    };
  } catch (error) {
    return largeUnblamable(error);
  }
}

async function readCommittedFile(
  git: GitCommandRunner,
  { worktreePath, path }: ReadFileBlame,
  oid: string,
): Promise<FileBlame> {
  try {
    const content = await runRepositoryGit(
      git,
      worktreePath,
      ["cat-file", "blob", `${oid}:${path}`],
      {
        globalArguments: ["--no-replace-objects"],
        maxOutputBytes: blameByteLimit,
      },
    );
    if (content.includes("\0")) return unblamable("binary");
    const lines = content.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    return {
      _tag: "Blamed",
      text: lines.join("\n"),
      ranges:
        lines.length === 0
          ? []
          : [{ start: 1, count: lines.length, oid, originalLine: 1 }],
      commits: [],
      untraced: [{ oid, path }],
    };
  } catch (error) {
    return largeUnblamable(error);
  }
}

async function traceLines(
  git: GitCommandRunner,
  { worktreePath, oid, path, start }: TraceLines,
): Promise<LineTrace> {
  const { ranges, commits } = parseBlame(
    await blame(git, worktreePath, [
      "-L",
      `${start},+${tracedLines}`,
      oid,
      "--",
      path,
    ]),
  );
  return { ranges, commits };
}

function blame(
  git: GitCommandRunner,
  worktreePath: string,
  args: readonly string[],
) {
  return runRepositoryGit(
    git,
    worktreePath,
    ["blame", "--porcelain", "--no-textconv", "-w", "-M", ...args],
    {
      globalArguments: ["--no-replace-objects", "-c", "core.quotePath=false"],
      timeoutMilliseconds: 120_000,
    },
  );
}

async function workingFileUnblamable(worktreePath: string, path: string) {
  const file = await safeChangePath(worktreePath, path).catch(() => null);
  if (file === null) return null;
  const stats = await lstat(file).catch(() => null);
  if (!stats?.isFile()) return null;
  if (stats.size > blameByteLimit) return unblamable("large");
  const text = await readFile(file, "utf8").catch(() => "");
  return text.includes("\0") ? unblamable("binary") : null;
}

function largeUnblamable(error: unknown) {
  if (isGitFailed(error) && error.reason === "OutputTooLarge")
    return unblamable("large");
  throw error;
}

function parseBlame(output: string) {
  const lines: string[] = [];
  const ranges: BlameRange[] = [];
  const commits = new Map<string, BlameCommit>();
  const boundaries = new Set<string>();
  const rows = output.split("\n");
  let index = 0;
  while (index < rows.length) {
    const header = groupHeader.exec(rows[index] ?? "");
    index += 1;
    if (header === null) continue;
    const [, oid = "", originalLine = "0", finalLine = "0", count] = header;
    const fields = new Map<string, string>();
    while (index < rows.length && !rows[index]?.startsWith("\t")) {
      const row = rows[index] ?? "";
      const space = row.indexOf(" ");
      fields.set(
        space < 0 ? row : row.slice(0, space),
        space < 0 ? "" : row.slice(space + 1),
      );
      index += 1;
    }
    lines.push(rows[index]?.slice(1).replace(/\r$/, "") ?? "");
    index += 1;
    const committed = !uncommitted.test(oid);
    if (committed && !commits.has(oid)) commits.set(oid, commit(oid, fields));
    if (fields.has("boundary")) boundaries.add(oid);
    if (count !== undefined)
      ranges.push({
        start: Number(finalLine),
        count: Number(count),
        oid: committed ? oid : null,
        originalLine: Number(originalLine),
      });
  }
  return { lines, ranges, commits: [...commits.values()], boundaries };
}

function commit(oid: string, fields: ReadonlyMap<string, string>): BlameCommit {
  const previous = fields.get("previous");
  const space = previous?.indexOf(" ") ?? -1;
  return {
    oid,
    subject: (fields.get("summary") ?? "").slice(0, 1_024),
    author: (fields.get("author") ?? "").slice(0, 256),
    email: (fields.get("author-mail") ?? "")
      .replace(/^<|>$/g, "")
      .slice(0, 320),
    authoredAt: Number.parseInt(fields.get("author-time") ?? "", 10) || 0,
    path: unquote(fields.get("filename") ?? ""),
    previous:
      previous === undefined || space < 0
        ? null
        : {
            oid: previous.slice(0, space),
            path: unquote(previous.slice(space + 1)),
          },
  };
}

function unblamable(reason: "binary" | "large"): FileBlame {
  return { _tag: "Unblamable", reason };
}

function unquote(path: string) {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  const bytes: number[] = [];
  const body = path.slice(1, -1);
  let index = 0;
  while (index < body.length) {
    const char = String.fromCodePoint(body.codePointAt(index) ?? 0);
    const next = body[index + 1] ?? "";
    if (char !== "\\") {
      bytes.push(...Buffer.from(char));
      index += char.length;
    } else if (/[0-7]/.test(next)) {
      bytes.push(Number.parseInt(body.slice(index + 1, index + 4), 8));
      index += 4;
    } else {
      bytes.push(escapes[next] ?? next.charCodeAt(0));
      index += 2;
    }
  }
  return Buffer.from(bytes).toString();
}

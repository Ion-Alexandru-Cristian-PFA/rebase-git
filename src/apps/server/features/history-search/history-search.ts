import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  type CodeMatch,
  type CodeSearchUpdate,
  HistorySearchApi,
  maximumCodeMatches,
  type SearchCode,
} from "#contracts/history-search/history-search.contract.ts";
import {
  type EnvironmentFeature,
  stream,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
  streamRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import type { RepositoryAccess } from "#server/repository/repository-access.ts";

const commitMarker = "\x1e";
const progressMarker = "\x1f";
const recordStart = new RegExp(`(?=[${commitMarker}${progressMarker}])`);
const matchBatch = 256;
const searchTimeoutMilliseconds = 30 * 60_000;
const finished: CodeSearchUpdate = { _tag: "CodeSearchProgress", percent: 100 };

export function historySearchFeature({
  access,
  git,
}: {
  readonly access: RepositoryAccess;
  readonly git: GitCommandRunner;
}): EnvironmentFeature {
  return {
    routes: [
      stream(HistorySearchApi.code, (input, { signal }) =>
        searchCode(access, git, input, signal),
      ),
    ],
  };
}

async function* searchCode(
  access: RepositoryAccess,
  git: GitCommandRunner,
  input: SearchCode,
  signal: AbortSignal,
) {
  try {
    await access.requireWorktree(input);
    yield* searchCommits(git, input, signal);
  } catch (error) {
    throw isGitFailed(error)
      ? repositoryRejected("GitFailed", error.detail)
      : error;
  }
}

async function* searchCommits(
  git: GitCommandRunner,
  { worktreePath, roots, text, path }: SearchCode,
  signal: AbortSignal,
): AsyncGenerator<CodeSearchUpdate> {
  const pathspec = path === undefined ? [] : pathsNamed(path);
  const walks = new AbortController();
  const revisions = {
    input: `${roots.join("\n")}\n`,
    literalPathspecs: false,
    timeoutMilliseconds: searchTimeoutMilliseconds,
    signal: AbortSignal.any([signal, walks.signal]),
  };
  const total = runRepositoryGit(
    git,
    worktreePath,
    ["rev-list", "--count", "--stdin", "--", ...pathspec],
    revisions,
  ).then(Number, () => undefined);
  const oids = streamRepositoryGit(
    git,
    worktreePath,
    ["rev-list", "--stdin", "--", ...pathspec],
    revisions,
  );
  const parser = createCodeMatchParser();
  const chunks = streamRepositoryGit(
    git,
    worktreePath,
    [
      "diff-tree",
      "--stdin",
      "--root",
      "-r",
      "-M",
      "-z",
      "--name-only",
      "--no-ext-diff",
      "--no-textconv",
      `--format=${commitMarker}%H`,
      ...(text === text.toLowerCase() ? ["--regexp-ignore-case"] : []),
      `-G${escapeRegularExpression(text)}`,
      "--",
      ...pathspec,
    ],
    {
      input: withProgressMarkers(oids, total),
      literalPathspecs: false,
      timeoutMilliseconds: searchTimeoutMilliseconds,
      signal,
    },
  );
  try {
    for await (const chunk of chunks)
      for (const update of parser.accept(chunk)) {
        yield update;
        if (update === finished) return;
      }
    for (const update of parser.finish()) {
      yield update;
      if (update === finished) return;
    }
  } finally {
    walks.abort();
  }
}

async function* withProgressMarkers(
  oids: AsyncIterable<string>,
  total: Promise<number | undefined>,
) {
  let count: number | undefined;
  total.then((value) => {
    count = value;
  });
  let rest = "";
  let listed = 0;
  let reported = 0;
  for await (const chunk of oids) {
    const lines = `${rest}${chunk}`.split("\n");
    rest = lines.pop() ?? "";
    let input = "";
    for (const oid of lines) {
      listed += 1;
      input += `${oid}\n`;
      const percent =
        count === undefined ? 0 : Math.floor((listed * 100) / count);
      if (percent > reported && percent < 100) {
        reported = percent;
        input += `${progressMarker}${percent}\n`;
      }
    }
    yield input;
  }
  yield `${progressMarker}100\n`;
}

function createCodeMatchParser() {
  let rest = "";
  let found = 0;
  let pending: CodeMatch[] = [];
  const flush = (): CodeSearchUpdate[] => {
    if (pending.length === 0) return [];
    const matches = pending;
    pending = [];
    return [{ _tag: "CodeMatches", matches }];
  };
  const read = (record: string): CodeSearchUpdate[] => {
    if (record.startsWith(progressMarker)) {
      const percent = Number.parseInt(record.slice(1), 10);
      return [
        ...flush(),
        ...(percent === 100
          ? [finished]
          : [{ _tag: "CodeSearchProgress", percent } as const]),
      ];
    }
    const end = record.indexOf("\0");
    if (!record.startsWith(commitMarker) || end < 0) return [];
    found += 1;
    pending.push({
      oid: record.slice(1, end),
      paths: record
        .slice(end + 1)
        .replace(/^\n/, "")
        .split("\0")
        .filter(Boolean),
    });
    if (found >= maximumCodeMatches) return [...flush(), finished];
    return pending.length >= matchBatch ? flush() : [];
  };
  return {
    accept: (chunk: string) => {
      const start = chunk.search(recordStart);
      if (start < 0) {
        rest += chunk;
        return [];
      }
      const records = [
        `${rest}${chunk.slice(0, start)}`,
        ...chunk.slice(start).split(recordStart),
      ];
      rest = records.pop() ?? "";
      return records.flatMap(read);
    },
    finish: () => {
      const last = rest;
      rest = "";
      return [...read(last), ...flush(), finished];
    },
  };
}

function pathsNamed(path: string) {
  const name = path.replace(/^(\.?\/)+|\/+$/g, "").replace(/[[\]\\]/g, "\\$&");
  return name === ""
    ? []
    : [`:(glob,icase)**/${name}`, `:(glob,icase)**/${name}/**`];
}

function escapeRegularExpression(text: string) {
  return text.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&");
}

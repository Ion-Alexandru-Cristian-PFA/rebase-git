import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  HistorySearchApi,
  maximumMatches,
  type SearchMatch,
  type SearchRequest,
  type SearchUpdate,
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
const commitIdLength = 40;
const recordStart = new RegExp(
  `(?=${commitMarker}[0-9a-f]{${commitIdLength}}|${progressMarker}\\d)`,
);
const matchBatch = 256;
const wordsBefore = 40;
const searchTimeoutMilliseconds = 30 * 60_000;
const finished: SearchUpdate = { _tag: "SearchProgress", percent: 100 };

export function historySearchFeature({
  access,
  git,
}: {
  readonly access: RepositoryAccess;
  readonly git: GitCommandRunner;
}): EnvironmentFeature {
  return {
    routes: [
      stream(HistorySearchApi.search, (input, { signal }) =>
        searchHistory(access, git, input, signal),
      ),
    ],
  };
}

async function* searchHistory(
  access: RepositoryAccess,
  git: GitCommandRunner,
  input: SearchRequest,
  signal: AbortSignal,
) {
  try {
    await access.requireWorktree(input);
    yield* input.within === "Changes"
      ? searchChanges(git, input, signal)
      : searchMessages(git, input, signal);
  } catch (error) {
    throw isGitFailed(error)
      ? repositoryRejected("GitFailed", error.detail)
      : error;
  }
}

async function* searchMessages(
  git: GitCommandRunner,
  { worktreePath, roots, text, path }: SearchRequest,
  signal: AbortSignal,
): AsyncGenerator<SearchUpdate> {
  const pathspec = path === undefined ? [] : pathsNamed(path);
  const chunks = streamRepositoryGit(
    git,
    worktreePath,
    [
      "rev-list",
      "--stdin",
      `--max-count=${maximumMatches}`,
      "--fixed-strings",
      ...caseFlags(text),
      `--grep=${text}`,
      `--format=${commitMarker}%H%x00%B`,
      "--",
      ...pathspec,
    ],
    {
      input: `${roots.join("\n")}\n`,
      literalPathspecs: false,
      timeoutMilliseconds: searchTimeoutMilliseconds,
      signal,
    },
  );
  const foundIn = (line = "") =>
    (ignoresCase(text) ? line.toLowerCase() : line).indexOf(text);
  yield* parsedMatches(chunks, (message) => {
    const [subject, ...body] = message.split("\n");
    const includes = (line: string | undefined) => foundIn(line) >= 0;
    const at = includes(subject) ? -1 : body.findIndex(includes);
    const matched = body[at]?.trim() ?? "";
    const excerpt = matched.slice(wordNear(matched, foundIn(matched)));
    const line =
      at < 0
        ? undefined
        : [
            excerpt.length < matched.length || body[at - 1]?.trim() ? "…" : "",
            [excerpt, body[at + 1]?.trim()].filter(Boolean).join(" "),
            body[at + 1]?.trim() && body[at + 2]?.trim() ? "…" : "",
          ].join("");
    return {
      paths: [],
      ...(line === undefined ? {} : { line: line.slice(0, 1_000) }),
    };
  });
}

function wordNear(line: string, found: number) {
  const start = found - wordsBefore;
  if (start <= 0) return 0;
  const word = line.indexOf(" ", start) + 1;
  return word === 0 ? found : Math.min(word, found);
}

async function* searchChanges(
  git: GitCommandRunner,
  { worktreePath, roots, text, path }: SearchRequest,
  signal: AbortSignal,
): AsyncGenerator<SearchUpdate> {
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
      ...caseFlags(text),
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
    yield* parsedMatches(chunks, (names) => ({
      paths: names.replace(/^\n/, "").split("\0").filter(Boolean),
    }));
  } finally {
    walks.abort();
  }
}

type MatchDetails = Omit<SearchMatch, "oid">;

async function* parsedMatches(
  chunks: AsyncIterable<string>,
  details: (record: string) => MatchDetails,
) {
  const parser = createMatchParser(details);
  for await (const chunk of chunks)
    for (const update of parser.accept(chunk)) {
      yield update;
      if (update === finished) return;
    }
  for (const update of parser.finish()) {
    yield update;
    if (update === finished) return;
  }
}

function ignoresCase(text: string) {
  return text === text.toLowerCase();
}

function caseFlags(text: string) {
  return ignoresCase(text) ? ["--regexp-ignore-case"] : [];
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

function createMatchParser(details: (record: string) => MatchDetails) {
  let rest = "";
  let found = 0;
  let pending: SearchMatch[] = [];
  const flush = (): SearchUpdate[] => {
    if (pending.length === 0) return [];
    const matches = pending;
    pending = [];
    return [{ _tag: "SearchMatches", matches }];
  };
  const read = (record: string): SearchUpdate[] => {
    if (record.startsWith(progressMarker)) {
      const percent = Number.parseInt(record.slice(1), 10);
      return [
        ...flush(),
        ...(percent === 100
          ? [finished]
          : [{ _tag: "SearchProgress", percent } as const]),
      ];
    }
    const end = record.indexOf("\0");
    if (!record.startsWith(commitMarker) || end < 0) return [];
    found += 1;
    pending.push({
      oid: record.slice(1, end),
      ...details(record.slice(end + 1)),
    });
    if (found >= maximumMatches) return [...flush(), finished];
    return pending.length >= matchBatch ? flush() : [];
  };
  return {
    accept: (chunk: string) => {
      const seen = Math.max(0, rest.length - commitIdLength);
      const recent = rest.slice(seen) + chunk;
      const start = recent.search(recordStart);
      if (start < 0) {
        rest += chunk;
        return [];
      }
      const records = [
        `${rest.slice(0, seen)}${recent.slice(0, start)}`,
        ...recent.slice(start).split(recordStart),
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

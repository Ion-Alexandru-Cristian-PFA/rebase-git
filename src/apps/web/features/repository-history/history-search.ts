import type {
  RepositoryCommit,
  RepositoryHistoryRefTarget,
} from "#contracts/repository-history/repository-history.contract.ts";
import { readCommits } from "#web/features/repository-history/history-database.ts";
import type { HistoryGraph } from "#web/features/repository-history/history-graph.ts";

const maximumScannedCommits = 4_096;
const chunkSize = 1_024;
const maximumIndexedCommits = 524_288;

interface SearchAuthor {
  readonly name: string;
  readonly email: string;
}

interface SearchEntry {
  readonly subject: string;
  readonly author: SearchAuthor;
}

class SearchIndex {
  private readonly entries = new Map<number, SearchEntry>();
  private readonly authors = new Map<string, SearchAuthor>();

  get(id: number) {
    return this.entries.get(id);
  }

  add(id: number, commit: RepositoryCommit) {
    const subject = commit.subject.toLowerCase();
    if (this.entries.size >= maximumIndexedCommits)
      return { subject, author: lowerCased(commit.author) };
    const entry = { subject, author: this.author(commit.author) };
    this.entries.set(id, entry);
    return entry;
  }

  private author(identity: SearchAuthor) {
    const key = `${identity.name}\0${identity.email}`;
    const known = this.authors.get(key);
    if (known !== undefined) return known;
    const author = lowerCased(identity);
    this.authors.set(key, author);
    return author;
  }
}

function lowerCased({ name, email }: SearchAuthor): SearchAuthor {
  return { name: name.toLowerCase(), email: email.toLowerCase() };
}

const searchIndexes = new WeakMap<HistoryGraph, SearchIndex>();
const refIndexes = new WeakMap<
  readonly RepositoryHistoryRefTarget[],
  ReadonlyMap<string, readonly string[]>
>();

export async function searchHistory(
  repository: number,
  graph: HistoryGraph,
  refTargets: readonly RepositoryHistoryRefTarget[],
  query: {
    readonly text: string;
    readonly limit: number;
    readonly cursor?: string;
  },
  signal: AbortSignal,
) {
  if (
    !Number.isInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > 100 ||
    query.text.length > 256
  )
    throw new Error("History search query exceeds its limits");
  const { found, cursor } = await scanHistory(
    repository,
    graph,
    refTargets,
    query,
    signal,
  );
  const commits =
    found.length === 0 ? [] : await readCommits(repository, found);
  signal.throwIfAborted();
  return { commits, ...(cursor === undefined ? {} : { cursor }) };
}

export async function scanHistory(
  repository: number,
  graph: HistoryGraph,
  refTargets: readonly RepositoryHistoryRefTarget[],
  query: {
    readonly text: string;
    readonly limit?: number;
    readonly cursor?: string;
  },
  signal: AbortSignal,
): Promise<{ readonly found: readonly string[]; readonly cursor?: string }> {
  const limit = query.limit ?? Number.POSITIVE_INFINITY;
  const after = decodeCursor(repository, query.text, query.cursor);
  const matcher = createSearchMatcher(query.text, refTargets);
  if (matcher === undefined) return { found: [] };
  const newest = graph.newest();
  let next = resumePosition(graph, newest, after);
  const end = Math.min(newest.length, next + maximumScannedCommits);
  const index = searchIndexes.get(graph) ?? new SearchIndex();
  searchIndexes.set(graph, index);
  const found: string[] = [];
  while (next < end && found.length < limit) {
    signal.throwIfAborted();
    const slice = newest.subarray(next, Math.min(end, next + chunkSize));
    const missing = Array.from(slice, (id) => graph.oid(id)).filter(
      (oid, position) =>
        matcher.candidate(oid) &&
        index.get(slice[position] ?? -1) === undefined,
    );
    const read = new Map<string, SearchEntry>();
    if (missing.length > 0) {
      for (const commit of await readCommits(repository, missing))
        read.set(commit.oid, index.add(graph.id(commit.oid) ?? -1, commit));
      signal.throwIfAborted();
    }
    for (const id of slice) {
      next += 1;
      const oid = graph.oid(id);
      const entry = read.get(oid) ?? index.get(id);
      if (entry !== undefined && matcher.matches(oid, entry)) found.push(oid);
      if (found.length === limit) break;
    }
  }
  return next < newest.length
    ? {
        found,
        cursor: encodeCursor(
          repository,
          query.text,
          graph.oid(newest[next - 1] ?? -1),
        ),
      }
    : { found };
}

export interface SearchToken {
  readonly kind: "any" | "author" | "ref";
  readonly value: string;
}

export function parseSearchTokens(text: string): readonly SearchToken[] {
  const words = normalizeHistorySearch(text).matchAll(
    /(?<!\S)(author|ref):(?:"([^"]*)"?|(\S*))|(\S+)/g,
  );
  return [...words].flatMap(([, field, quoted, plain, word]): SearchToken[] => {
    const value = (quoted ?? plain ?? word ?? "").trim();
    if (value === "") return [];
    return [
      { kind: field === "author" || field === "ref" ? field : "any", value },
    ];
  });
}

export function withoutField(text: string) {
  const whole = /^\s*(?:author|ref):(?:"([^"]*)"?|(\S*))\s*$/.exec(text);
  return whole === null ? text : (whole[1] ?? whole[2] ?? "");
}

export function hasField(text: string) {
  return /(?<!\S)(?:author|ref):/.test(text);
}

export function searchByField(field: "author" | "ref", text: string) {
  const typed = text.trim();
  const plain = withoutField(typed);
  const value = plain === "" || typed.startsWith(`${field}:`) ? plain : typed;
  if (hasField(value)) return `${value} ${field}:""`;
  return `${field}:"${value.replaceAll('"', "")}"`;
}

function createSearchMatcher(
  text: string,
  refs: readonly RepositoryHistoryRefTarget[],
) {
  const tokens = parseSearchTokens(text);
  if (tokens.length === 0) return undefined;
  const refsByOid = refIndex(refs);
  const needsRef = tokens.some((token) => token.kind === "ref");
  return {
    candidate: (oid: string) => !needsRef || refsByOid.has(oid),
    matches: (oid: string, entry: SearchEntry) =>
      matchesTokens(oid, entry, tokens, refsByOid.get(oid)),
  };
}

function refIndex(refs: readonly RepositoryHistoryRefTarget[]) {
  const cached = refIndexes.get(refs);
  if (cached !== undefined) return cached;
  const refsByOid = new Map<string, string[]>();
  for (const ref of refs) {
    const names = refsByOid.get(ref.oid) ?? [];
    names.push(ref.name.toLowerCase());
    refsByOid.set(ref.oid, names);
  }
  refIndexes.set(refs, refsByOid);
  return refsByOid;
}

function matchesTokens(
  oid: string,
  { subject, author }: SearchEntry,
  tokens: readonly SearchToken[],
  refNames: readonly string[] | undefined,
) {
  for (const token of tokens) {
    if (token.kind === "author") {
      if (
        !author.name.includes(token.value) &&
        !author.email.includes(token.value)
      )
        return false;
    } else if (token.kind === "ref") {
      if (
        refNames === undefined ||
        !refNames.some((name) => name.includes(token.value))
      )
        return false;
    } else if (
      !subject.includes(token.value) &&
      !author.name.includes(token.value) &&
      !author.email.includes(token.value) &&
      !oid.includes(token.value) &&
      !refNames?.some((name) => name.includes(token.value))
    ) {
      return false;
    }
  }
  return true;
}

function normalizeHistorySearch(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function resumePosition(
  graph: HistoryGraph,
  newest: Int32Array,
  after: string | undefined,
) {
  if (after === undefined) return 0;
  const position = newest.indexOf(graph.id(after) ?? -1);
  if (position < 0)
    throw new Error("History search cursor does not match this query");
  return position + 1;
}

function encodeCursor(repository: number, text: string, oid: string) {
  return encodeURIComponent(
    JSON.stringify([4, repository, normalizeHistorySearch(text), oid]),
  );
}

function decodeCursor(
  repository: number,
  text: string,
  cursor: string | undefined,
) {
  if (cursor === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(decodeURIComponent(cursor));
    if (
      Array.isArray(value) &&
      value.length === 4 &&
      value[0] === 4 &&
      value[1] === repository &&
      value[2] === normalizeHistorySearch(text) &&
      typeof value[3] === "string" &&
      /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(value[3])
    )
      return value[3];
  } catch {}
  throw new Error("History search cursor does not match this query");
}

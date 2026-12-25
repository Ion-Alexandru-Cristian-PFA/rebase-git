import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  HistorySearchApi,
  maximumMatches,
  type SearchMatch,
} from "#contracts/history-search/history-search.contract.ts";
import type { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import type { CommitMatch } from "#web/features/commit-inspection/commit-input.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { withoutField } from "#web/features/repository-history/history-search.ts";
import type {
  HistorySearchCount,
  HistorySearchPage,
  HistorySnapshot,
} from "#web/features/repository-history/history-worker-protocol.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  requestFailure,
} from "#web/platform/query/request-failure.ts";

const pageSize = 20;
const restoredPageSize = 100;
const searchFailed = "Could not search cached history.";

export type SearchMode = "Commits" | "Messages" | "Code";

export type OpenCommitResult = (
  oid: string,
  signal: AbortSignal,
  options: {
    readonly keepFocus: boolean;
    readonly match: CommitMatch | undefined;
  },
) => Promise<void>;

interface HistorySearchState {
  readonly mode: SearchMode;
  readonly text: string;
  readonly path: string;
  readonly commits: readonly RepositoryCommit[];
  readonly matches: ReadonlyMap<string, SearchMatch>;
  readonly cursor: string | undefined;
  readonly total: number | undefined;
  readonly complete: boolean;
  readonly loading: boolean;
  readonly navigating: boolean;
  readonly selected: number;
  readonly progress: number | undefined;
  readonly stopped: boolean;
  readonly limited: boolean;
  readonly error: string | undefined;
}

const emptySearch: HistorySearchState = {
  mode: "Commits",
  text: "",
  path: "",
  commits: [],
  matches: new Map(),
  cursor: undefined,
  total: undefined,
  complete: false,
  loading: false,
  navigating: false,
  selected: -1,
  progress: undefined,
  stopped: false,
  limited: false,
  error: undefined,
};

export function useHistorySearch(
  history: RepositoryHistory,
  { revision, synchronization, refTargets }: HistorySnapshot,
  opened: boolean,
  highlighted: string | undefined,
  onNavigate: OpenCommitResult,
  onClear: () => void,
) {
  const [state, setState] = useState(emptySearch);
  const errorToast = useErrorToast();
  const { subscribe } = useEnvironment();
  const repository = useRepositoryScope();
  const navigating = state.navigating;
  const latest = useRef(state);
  const running = useRef<AbortController | undefined>(undefined);
  const listAgain = useRef(() => {});
  const selectedOid = useRef<string | undefined>(undefined);
  const openedResult = useRef(false);
  const navigate = useRef(onNavigate);
  const roots = useMemo(
    () => [...new Set(refTargets.map((ref) => ref.oid))].sort(),
    [refTargets],
  );
  const scope = useRef({ repository, subscribe, roots });
  const searchedRoots = useRef(roots);
  const currentRevision = useRef(revision);
  const highlightedOid = useRef(highlighted);
  const searched = useRef({ history, revision });
  const shownRevision = useRef(revision);
  useLayoutEffect(() => {
    navigate.current = onNavigate;
    scope.current = { repository, subscribe, roots };
    currentRevision.current = revision;
    highlightedOid.current = highlighted;
  });
  const publish = useCallback((next: HistorySearchState) => {
    latest.current = next;
    setState(next);
  }, []);
  const begin = useCallback(() => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    return controller.signal;
  }, []);

  const listMatches = useCallback(
    async (
      matches: ReadonlyMap<string, SearchMatch>,
      signal: AbortSignal,
    ): Promise<Partial<HistorySearchState>> => {
      const listed = new Set(latest.current.commits.map(({ oid }) => oid));
      const found = await history.ask(
        {
          _tag: "Commits",
          oids: [...matches.keys()].filter((oid) => !listed.has(oid)),
        },
        signal,
      );
      const known = new Map(
        [...latest.current.commits, ...found].map((commit) => [
          commit.oid,
          commit,
        ]),
      );
      const commits = [...matches.keys()].flatMap(
        (oid) => known.get(oid) ?? [],
      );
      return {
        commits,
        matches,
        selected: commits.findIndex(({ oid }) => oid === selectedOid.current),
      };
    },
    [history],
  );

  const searchServer = useCallback(
    (signal: AbortSignal) => {
      const { mode, text, path } = latest.current;
      const { repository, subscribe, roots } = scope.current;
      searchedRoots.current = roots;
      if (repository === undefined || roots.length === 0) {
        publish({ ...latest.current, loading: false, progress: undefined });
        return;
      }
      let order = Promise.resolve();
      let queued = false;
      let found = 0;
      let pending: SearchMatch[] = [];
      let progress = latest.current.progress;
      let failed = false;
      const stream = new AbortController();
      const show = (next: Partial<HistorySearchState>) => {
        if (!signal.aborted && !failed) publish({ ...latest.current, ...next });
      };
      const fail = (error: string) => {
        show({ loading: false, progress: undefined, error });
        failed = true;
        stream.abort();
      };
      const showPending = async () => {
        queued = false;
        const found = pending;
        const reached = progress;
        pending = [];
        const matches = new Map(latest.current.matches);
        for (const match of found) matches.set(match.oid, match);
        if (matches.size === latest.current.commits.length) {
          show({ progress: reached });
          return;
        }
        show({ ...(await listMatches(matches, signal)), progress: reached });
      };
      const list = () => {
        if (queued) return;
        queued = true;
        order = order
          .then(() => {
            if (!signal.aborted && !failed) return showPending();
          })
          .catch(() => fail(searchFailed));
      };
      listAgain.current = list;
      void subscribe(
        HistorySearchApi.search,
        {
          repositoryId: repository.repositoryId,
          worktreePath: repository.worktreePath,
          within: mode === "Code" ? "Changes" : "Messages",
          text,
          roots,
          ...(mode !== "Code" || path.trim() === ""
            ? {}
            : { path: path.trim() }),
        },
        (update) => {
          if (update._tag === "SearchProgress") progress = update.percent;
          else {
            pending.push(...update.matches);
            found += update.matches.length;
          }
          list();
        },
        AbortSignal.any([signal, stream.signal]),
      ).then(
        () =>
          order.then(() =>
            show({
              loading: false,
              complete: true,
              progress: undefined,
              limited: found >= maximumMatches,
            }),
          ),
        (error: unknown) =>
          fail(describeFailure(requestFailure<RepositoryRejected>(error))),
      );
    },
    [listMatches, publish],
  );

  const restore = useCallback(
    async (signal: AbortSignal) => {
      const revision = currentRevision.current;
      searched.current = { history, revision };
      const page = await restoreResults(
        history,
        latest.current.text,
        [selectedOid.current, highlightedOid.current].filter(
          (oid) => oid !== undefined,
        ),
        signal,
      );
      if (signal.aborted) return;
      const selected = page.commits.findIndex(
        (commit) => commit.oid === selectedOid.current,
      );
      if (selected < 0) selectedOid.current = undefined;
      shownRevision.current = revision;
      publish({
        ...latest.current,
        commits: page.commits,
        cursor: page.cursor,
        total: undefined,
        complete: page.complete,
        loading: false,
        selected,
      });
    },
    [history, publish],
  );

  const search = useCallback(
    (keepResults = false) => {
      const signal = begin();
      const { mode, text, path } = latest.current;
      const searching = text.trim() !== "";
      if (!keepResults)
        publish({
          ...emptySearch,
          mode,
          text,
          path,
          loading: searching,
          progress: searching && mode !== "Commits" ? 0 : undefined,
        });
      if (!searching) return;
      if (mode !== "Commits") {
        searchServer(signal);
        return;
      }
      restore(signal).catch(() => {
        if (!signal.aborted)
          publish({ ...latest.current, loading: false, error: searchFailed });
      });
    },
    [begin, publish, restore, searchServer],
  );

  useEffect(() => {
    const previous = searched.current;
    const switched = previous.history !== history;
    const outdated =
      previous.revision !== revision ||
      (synchronization === "complete" && !state.loading && !state.complete);
    if (!switched && (!opened || navigating || !outdated)) return;
    searched.current = { history, revision };
    if (switched) search();
    else if (latest.current.mode === "Commits" && latest.current.text !== "")
      search(true);
  }, [
    history,
    revision,
    synchronization,
    state.loading,
    state.complete,
    opened,
    navigating,
    search,
  ]);
  const { mode, stopped } = state;
  useEffect(() => {
    if (mode === "Commits" || !opened || navigating || stopped) return;
    if (!state.loading && searchedRoots.current.join() !== roots.join())
      search();
  }, [mode, opened, navigating, stopped, state.loading, roots, search]);
  useEffect(() => () => running.current?.abort(), []);
  const unlisted =
    mode !== "Commits" && state.matches.size > state.commits.length;
  const listingAt = opened && unlisted && !navigating ? revision : undefined;
  useEffect(() => {
    if (listingAt === undefined) return;
    if (state.loading) return listAgain.current();
    const listing = new AbortController();
    const { matches, commits } = latest.current;
    void listMatches(matches, listing.signal).then(
      (next) => {
        if (
          !listing.signal.aborted &&
          (next.commits?.length ?? 0) > commits.length
        )
          publish({ ...latest.current, ...next });
      },
      () => {},
    );
    return () => listing.abort();
  }, [listingAt, state.loading, listMatches, publish]);

  const { text, cursor, total, loading } = state;
  const shown = state.commits.length;
  useEffect(() => {
    if (!opened || loading || total !== undefined || cursor === undefined)
      return;
    const counting = new AbortController();
    void countMatches(history, text, cursor, counting.signal).then(
      (rest) => {
        if (!counting.signal.aborted)
          publish({ ...latest.current, total: shown + rest });
      },
      () => {},
    );
    return () => counting.abort();
  }, [history, opened, text, cursor, total, loading, shown, publish]);

  const loadPage = async (signal: AbortSignal) => {
    const { cursor, text } = latest.current;
    if (cursor === undefined) return;
    publish({ ...latest.current, loading: true });
    const page = await readPage(history, text, cursor, signal);
    publish({
      ...latest.current,
      commits: [...latest.current.commits, ...page.commits],
      cursor: page.cursor,
      complete: page.complete,
      loading: false,
    });
  };

  const open = (pick: () => number, stepping: boolean) => {
    const current = latest.current;
    if (current.navigating || isSearching(current)) return;
    const signal =
      current.mode !== "Commits" && running.current !== undefined
        ? running.current.signal
        : begin();
    publish({ ...current, navigating: true, error: undefined });
    void (async () => {
      if (
        stepping &&
        latest.current.mode === "Commits" &&
        latest.current.text !== "" &&
        shownRevision.current !== currentRevision.current
      )
        await restore(signal);
      const index = pick();
      if (index >= latest.current.commits.length) await loadPage(signal);
      const commit = latest.current.commits[index];
      if (commit === undefined) return;
      selectedOid.current = commit.oid;
      openedResult.current = true;
      publish({ ...latest.current, selected: index });
      await navigate.current(commit.oid, signal, {
        keepFocus: stepping || latest.current.mode === "Code",
        match: commitMatch(latest.current, commit.oid),
      });
    })().then(
      () => {
        if (!signal.aborted) settle();
      },
      () => {
        if (signal.aborted) return;
        settle();
        errorToast.show("openSearchResult");
      },
    );
  };

  const knowsAll = () =>
    latest.current.cursor === undefined &&
    (latest.current.mode === "Commits" || !latest.current.loading);

  const settle = () => {
    const current = latest.current;
    publish({
      ...current,
      navigating: false,
      loading: current.mode !== "Commits" && current.loading,
    });
  };

  const restart = (next: Partial<HistorySearchState>) => {
    selectedOid.current = undefined;
    publish({ ...latest.current, ...next });
    search();
    if (latest.current.text === "" && openedResult.current) {
      openedResult.current = false;
      onClear();
    }
  };

  return {
    ...state,
    complete: state.complete && !unlisted,
    setText: (value: string) => {
      const text = value.slice(0, 256);
      if (text !== latest.current.text) restart({ text });
    },
    clear: () => restart({ text: "", path: "" }),
    setMode: (mode: SearchMode) => {
      const { mode: before, text } = latest.current;
      if (mode === before) return;
      restart({
        mode,
        text: mode === "Commits" ? text : withoutField(text),
        path: "",
      });
    },
    setPath: (path: string) => {
      if (path !== latest.current.path) restart({ path });
    },
    stop: () => {
      running.current?.abort();
      running.current = undefined;
      publish({
        ...latest.current,
        loading: false,
        navigating: false,
        progress: undefined,
        stopped: true,
      });
    },
    retry: () => search(),
    loadMore: () => {
      const current = latest.current;
      if (
        current.loading ||
        current.navigating ||
        current.error !== undefined ||
        current.cursor === undefined
      )
        return;
      const signal = begin();
      void loadPage(signal).catch(() => {
        if (!signal.aborted)
          publish({ ...latest.current, loading: false, error: searchFailed });
      });
    },
    searching: isSearching(state),
    navigate: (index: number, { keepFocus }: { keepFocus: boolean }) => {
      const oid = state.commits[index]?.oid;
      open(
        () =>
          oid === undefined
            ? index
            : latest.current.commits.findIndex((commit) => commit.oid === oid),
        keepFocus,
      );
    },
    knowsAll,
    next: () =>
      open(() => {
        const index = latest.current.selected + 1;
        return index >= latest.current.commits.length && knowsAll() ? 0 : index;
      }, true),
    previous: (from?: number) => {
      const oid = from === undefined ? undefined : state.commits[from]?.oid;
      open(() => {
        const { commits } = latest.current;
        const selected =
          oid === undefined
            ? latest.current.selected
            : commits.findIndex((commit) => commit.oid === oid);
        if (selected > 0) return selected - 1;
        return selected < 0 || knowsAll() ? commits.length - 1 : 0;
      }, true);
    },
  };
}

function commitMatch(
  { mode, text, matches }: HistorySearchState,
  oid: string,
): CommitMatch | undefined {
  const match = matches.get(oid);
  if (mode === "Code" && match !== undefined)
    return { _tag: "Changes", text, paths: match.paths };
  return match?.line === undefined ? undefined : { _tag: "Message", text };
}

function isSearching({ mode, loading, cursor }: HistorySearchState) {
  return mode === "Commits" && loading && cursor === undefined;
}

async function readPage(
  history: RepositoryHistory,
  text: string,
  cursor: string | undefined,
  signal: AbortSignal,
): Promise<HistorySearchPage> {
  let continuation = cursor;
  for (;;) {
    const page = await history.ask(
      {
        _tag: "Search",
        text,
        limit: pageSize,
        ...(continuation === undefined ? {} : { cursor: continuation }),
      },
      signal,
    );
    if (page.commits.length > 0 || page.cursor === undefined) return page;
    if (page.cursor === continuation)
      throw new Error("History search did not advance");
    continuation = page.cursor;
  }
}

async function countMatches(
  history: RepositoryHistory,
  text: string,
  from: string,
  signal: AbortSignal,
) {
  let count = 0;
  let cursor: string | undefined = from;
  while (cursor !== undefined) {
    const next: HistorySearchCount = await history.ask(
      { _tag: "SearchCount", text, cursor },
      signal,
    );
    count += next.count;
    cursor = next.cursor;
  }
  return count;
}

async function restoreResults(
  history: RepositoryHistory,
  text: string,
  wanted: readonly string[],
  signal: AbortSignal,
) {
  if (wanted.length === 0) return readPage(history, text, undefined, signal);
  let page = await history.ask(
    { _tag: "Search", text, limit: pageSize },
    signal,
  );
  const commits = [...page.commits];
  while (
    !wanted.every((oid) => commits.some((commit) => commit.oid === oid)) &&
    page.cursor !== undefined
  ) {
    page = await history.ask(
      { _tag: "Search", text, limit: restoredPageSize, cursor: page.cursor },
      signal,
    );
    commits.push(...page.commits);
  }
  if (commits.length === 0 && page.cursor !== undefined)
    return readPage(history, text, page.cursor, signal);
  return { ...page, commits };
}

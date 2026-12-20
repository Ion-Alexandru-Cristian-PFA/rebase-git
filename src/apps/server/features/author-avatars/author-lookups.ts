import {
  currentRequest,
  inRequest,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  streamRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import type { SourceControl } from "#server/features/source-control/source-control.ts";

export type AuthorLookups = ReturnType<typeof authorLookups>;

interface Waiter {
  readonly resolve: (commit: string | undefined) => void;
  readonly reject: (error: unknown) => void;
}

export function authorLookupsByDirectory(
  git: GitCommandRunner,
  sourceControl: SourceControl,
) {
  const active = new Map<
    string,
    { readonly lookups: AuthorLookups; users: number }
  >();
  return async <Value>(
    directory: string,
    run: (lookups: AuthorLookups) => Promise<Value>,
  ) => {
    const shared = active.get(directory) ?? {
      lookups: authorLookups(git, sourceControl, directory),
      users: 0,
    };
    active.set(directory, shared);
    shared.users += 1;
    const signal = currentRequest()?.signal;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      shared.users -= 1;
      if (shared.users > 0) return;
      active.delete(directory);
      shared.lookups.close();
    };
    signal?.addEventListener("abort", release, { once: true });
    try {
      return await run(shared.lookups);
    } finally {
      signal?.removeEventListener("abort", release);
      release();
    }
  };
}

function authorLookups(
  git: GitCommandRunner,
  sourceControl: SourceControl,
  directory: string,
) {
  const controller = new AbortController();
  const latest = new Map<string, string>();
  const waiting = new Map<string, Set<Waiter>>();
  let hosted: ReturnType<SourceControl["hostedRepository"]> | undefined;
  let walk: AsyncIterator<string> | undefined;
  let walked = false;
  let failed: { readonly error: unknown } | undefined;
  let restarted = false;
  let reading = false;

  const owned = <Value>(run: () => Promise<Value>) => {
    const request = currentRequest();
    return request === undefined
      ? run()
      : inRequest({ ...request, signal: controller.signal }, run);
  };

  const settle = (email: string, commit: string | undefined) => {
    for (const waiter of waiting.get(email) ?? []) waiter.resolve(commit);
    waiting.delete(email);
  };

  const nextLine = async (remote: string): Promise<IteratorResult<string>> => {
    walk ??= lines(
      streamRepositoryGit(
        git,
        directory,
        [
          "log",
          "--no-show-signature",
          `--remotes=${remote}`,
          "--format=%H %ae",
        ],
        { signal: controller.signal },
      ),
    );
    try {
      return await walk.next();
    } catch (error) {
      walk = undefined;
      if (restarted || !isGitFailed(error) || error.reason !== "Timeout")
        throw error;
      restarted = true;
      return nextLine(remote);
    }
  };

  const read = async (remote: string) => {
    if (reading) return;
    reading = true;
    try {
      while (waiting.size > 0) {
        const next = await nextLine(remote);
        if (next.done) {
          walked = true;
          for (const email of [...waiting.keys()]) settle(email, undefined);
          return;
        }
        const space = next.value.indexOf(" ");
        const author = next.value.slice(space + 1).toLowerCase();
        if (latest.has(author)) continue;
        latest.set(author, next.value.slice(0, space));
        settle(author, latest.get(author));
      }
    } catch (error) {
      failed = { error };
      for (const waiters of waiting.values())
        for (const waiter of waiters) waiter.reject(error);
      waiting.clear();
    } finally {
      reading = false;
    }
  };

  return {
    hostedRepository: () =>
      (hosted ??= owned(() => sourceControl.hostedRepository(directory))),
    latestCommit: (remote: string, email: string) => {
      if (latest.has(email) || walked)
        return Promise.resolve(latest.get(email));
      if (failed !== undefined) return Promise.reject(failed.error);
      const signal = currentRequest()?.signal;
      if (signal?.aborted) return Promise.reject(signal.reason);
      return new Promise<string | undefined>((resolve, reject) => {
        const waiters = waiting.get(email) ?? new Set();
        const waiter = { resolve, reject };
        waiters.add(waiter);
        waiting.set(email, waiters);
        signal?.addEventListener(
          "abort",
          () => {
            waiters.delete(waiter);
            if (waiters.size === 0 && waiting.get(email) === waiters)
              waiting.delete(email);
            reject(signal.reason);
          },
          { once: true },
        );
        void read(remote);
      });
    },
    close: () => {
      controller.abort();
      walk?.return?.()?.catch(() => undefined);
    },
  };
}

async function* lines(chunks: AsyncIterable<string>) {
  let rest = "";
  for await (const chunk of chunks) {
    const parts = `${rest}${chunk}`.split("\n");
    rest = parts.pop() ?? "";
    yield* parts;
  }
  if (rest !== "") yield rest;
}

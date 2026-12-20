import {
  currentRequest,
  inRequest,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  streamRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import type { SourceControl } from "#server/features/source-control/source-control.ts";

export type AuthorLookups = ReturnType<typeof authorLookups>;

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
    try {
      return await run(shared.lookups);
    } finally {
      shared.users -= 1;
      if (shared.users === 0) {
        active.delete(directory);
        shared.lookups.close();
      }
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
  let hosted: ReturnType<SourceControl["hostedRepository"]> | undefined;
  let walk: AsyncIterator<string> | undefined;
  let walked = false;
  let reading: Promise<unknown> = Promise.resolve();

  const owned = <Value>(run: () => Promise<Value>) => {
    const request = currentRequest();
    return request === undefined
      ? run()
      : inRequest({ ...request, signal: controller.signal }, run);
  };

  const readUntil = async (remote: string, email: string) => {
    let restarted = false;
    while (!walked && !latest.has(email)) {
      walk ??= lines(
        streamRepositoryGit(
          git,
          directory,
          ["log", `--remotes=${remote}`, "--format=%H %ae"],
          { signal: controller.signal },
        ),
      );
      let next: IteratorResult<string>;
      try {
        next = await walk.next();
      } catch (error) {
        walk = undefined;
        if (restarted || controller.signal.aborted) throw error;
        restarted = true;
        continue;
      }
      if (next.done) {
        walked = true;
        break;
      }
      const space = next.value.indexOf(" ");
      const author = next.value.slice(space + 1).toLowerCase();
      if (!latest.has(author)) latest.set(author, next.value.slice(0, space));
    }
    return latest.get(email);
  };

  return {
    hostedRepository: () =>
      (hosted ??= owned(() => sourceControl.hostedRepository(directory))),
    latestCommit: (remote: string, email: string) => {
      const found = reading.then(() => readUntil(remote, email));
      reading = found.catch(() => undefined);
      return found;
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

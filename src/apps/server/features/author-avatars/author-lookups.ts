import {
  currentRequest,
  inRequest,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  type AuthorWalk,
  startAuthorWalk,
} from "#server/features/author-avatars/author-walk.ts";
import type { SourceControl } from "#server/features/source-control/source-control.ts";

const rememberedDirectories = 8;

export type AuthorLookups = ReturnType<DirectoryAuthors["burst"]>;

interface RemoteUrls {
  readonly remote: string;
  readonly urls: ReadonlyMap<string, string>;
}

type DirectoryAuthors = ReturnType<typeof directoryAuthors>;

export function createAuthorLookups(
  git: GitCommandRunner,
  sourceControl: SourceControl,
) {
  const directories = new Map<
    string,
    {
      readonly authors: DirectoryAuthors;
      burst?: AuthorLookups | undefined;
      users: number;
    }
  >();

  const forgetOldest = () => {
    for (const [directory, { authors, users }] of directories) {
      if (directories.size <= rememberedDirectories) return;
      if (users > 0) continue;
      directories.delete(directory);
      authors.close();
    }
  };

  return {
    share: async <Value>(
      directory: string,
      run: (lookups: AuthorLookups) => Promise<Value>,
    ) => {
      const shared = directories.get(directory) ?? {
        authors: directoryAuthors(git, sourceControl, directory),
        users: 0,
      };
      directories.delete(directory);
      directories.set(directory, shared);
      shared.users += 1;
      shared.burst ??= shared.authors.burst();
      const { burst } = shared;
      const signal = currentRequest()?.signal;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        shared.users -= 1;
        if (shared.users > 0) return;
        shared.burst = undefined;
        burst.end();
        forgetOldest();
      };
      signal?.addEventListener("abort", release, { once: true });
      try {
        return await run(burst);
      } finally {
        signal?.removeEventListener("abort", release);
        release();
      }
    },
    close: () => {
      for (const { authors, burst } of directories.values()) {
        burst?.end();
        authors.close();
      }
      directories.clear();
    },
  };
}

function directoryAuthors(
  git: GitCommandRunner,
  sourceControl: SourceControl,
  directory: string,
) {
  let current:
    | { readonly origin: string; readonly walk: AuthorWalk }
    | undefined;

  const start = (origin: string, tips: readonly string[]) => {
    const previous = current?.origin === origin ? current.walk : undefined;
    if (previous === undefined) current?.walk.stop();
    const known = previous?.state() === "Complete" ? previous : undefined;
    const walk = startAuthorWalk(
      git,
      directory,
      tips,
      previous === undefined ? "WhileWanted" : "ToTheEnd",
      known,
    );
    current = { origin, walk };
    return walk;
  };

  const walkFor = async (origin: string, remote: string) => {
    const tips = await remoteTips(git, directory, remote);
    if (current?.origin !== origin) return start(origin, tips);
    const { walk } = current;
    const usable =
      walk.state() === "Walking" ||
      (!walk.failed() && walk.tips.join() === tips.join());
    return usable ? walk : start(origin, tips);
  };

  return {
    burst: () => {
      const controller = new AbortController();
      let hosted: ReturnType<SourceControl["hostedRepository"]> | undefined;
      let walking: Promise<AuthorWalk> | undefined;
      const owned = <Value>(run: () => Promise<Value>) => {
        const request = currentRequest();
        return request === undefined
          ? run()
          : inRequest({ ...request, signal: controller.signal }, run);
      };
      return {
        hostedRepository: () =>
          (hosted ??= owned(() => sourceControl.hostedRepository(directory))),
        latestCommit: async ({ remote, urls }: RemoteUrls, email: string) => {
          const origin = `${remote} ${urls.get(remote)}`;
          walking ??= owned(() => walkFor(origin, remote));
          let walk = await walking;
          controller.signal.throwIfAborted();
          if (
            walk.state() === "Stopped" &&
            !walk.failed() &&
            !walk.latest.has(email)
          ) {
            if (current?.walk === walk) start(origin, walk.tips);
            walk = current?.walk ?? walk;
            walking = Promise.resolve(walk);
          }
          return walk.commitOf(email);
        },
        end: () => {
          controller.abort();
          current?.walk.stopUnlessFinishing();
        },
      };
    },
    close: () => current?.walk.stop(),
  };
}

async function remoteTips(
  git: GitCommandRunner,
  directory: string,
  remote: string,
) {
  const output = await runRepositoryGit(git, directory, [
    "for-each-ref",
    "--format=%(objectname)",
    `refs/remotes/${remote}/`,
  ]);
  return [...new Set(output.split("\n").filter((tip) => tip !== ""))].sort();
}

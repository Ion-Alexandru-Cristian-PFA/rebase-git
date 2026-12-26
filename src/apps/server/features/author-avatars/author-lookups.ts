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

  const walkFor = (origin: string, tips: readonly string[], email: string) => {
    if (current?.origin !== origin) return start(origin, tips);
    const { walk } = current;
    if (walk.state() === "Walking") return walk;
    const answers =
      !walk.failed() &&
      sameTips(walk.tips, tips) &&
      (walk.state() === "Complete" || walk.latest.has(email));
    return answers ? walk : start(origin, tips);
  };

  return {
    burst: () => {
      const controller = new AbortController();
      let hosted: ReturnType<SourceControl["hostedRepository"]> | undefined;
      let reading: Promise<readonly string[]> | undefined;
      let failedWalk: AuthorWalk | undefined;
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
          reading ??= owned(() => remoteTips(git, directory, remote));
          const tips = await reading;
          for (;;) {
            controller.signal.throwIfAborted();
            const walk = failedWalk ?? walkFor(origin, tips, email);
            const commit = await walk.commitOf(email).catch((error) => {
              if (walk.failed()) failedWalk = walk;
              throw error;
            });
            if (commit !== undefined || sameTips(walk.tips, tips))
              return commit;
          }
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

function sameTips(left: readonly string[], right: readonly string[]) {
  return left.join() === right.join();
}

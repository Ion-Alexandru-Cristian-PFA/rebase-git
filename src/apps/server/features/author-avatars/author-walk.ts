import { currentRequest } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  streamRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";

const walkDeadlineMilliseconds = 600_000;

interface AuthorCommits {
  readonly tips: readonly string[];
  readonly latest: ReadonlyMap<string, string>;
}

export type AuthorWalk = ReturnType<typeof startAuthorWalk>;

interface Waiter {
  readonly resolve: (commit: string | undefined) => void;
  readonly reject: (error: unknown) => void;
}

export function startAuthorWalk(
  git: GitCommandRunner,
  directory: string,
  tips: readonly string[],
  extent: "WhileWanted" | "ToTheEnd",
  known: AuthorCommits = { tips: [], latest: new Map() },
) {
  let older: ReadonlyMap<string, string> = known.latest;
  const controller = new AbortController();
  const latest = new Map<string, string>();
  const waiting = new Map<string, Set<Waiter>>();
  let state: "Walking" | "Complete" | "Stopped" = "Walking";
  let failure: { readonly error: unknown } | undefined;
  let reading = false;
  const commits = lines(
    streamRepositoryGit(
      git,
      directory,
      [
        "log",
        "--no-show-signature",
        "--ignore-missing",
        "--stdin",
        "--format=%H %ae",
      ],
      {
        environment: { GIT_GRAFT_FILE: "/dev/null" },
        globalArguments: ["--no-replace-objects"],
        input: [...tips, ...known.tips.map((tip) => `^${tip}`), ""].join("\n"),
        signal: controller.signal,
        timeoutMilliseconds: walkDeadlineMilliseconds,
      },
    ),
  );

  const settle = (email: string, commit: string | undefined) => {
    for (const waiter of waiting.get(email) ?? []) waiter.resolve(commit);
    waiting.delete(email);
  };

  const complete = () => {
    for (const [author, commit] of older)
      if (!latest.has(author)) latest.set(author, commit);
    older = new Map();
    state = "Complete";
    for (const email of [...waiting.keys()]) settle(email, latest.get(email));
  };

  const end = (error: unknown) => {
    state = "Stopped";
    for (const waiters of waiting.values())
      for (const waiter of waiters) waiter.reject(error);
    waiting.clear();
  };

  const read = async () => {
    if (reading) return;
    reading = true;
    try {
      while (extent === "ToTheEnd" || waiting.size > 0) {
        const next = await commits.next();
        if (state !== "Walking") return;
        if (next.done) return complete();
        const line = next.value;
        const author = line.slice(line.indexOf(" ") + 1).toLowerCase();
        if (latest.has(author)) continue;
        const commit = line.slice(0, line.indexOf(" "));
        latest.set(withoutSource(author), withoutSource(commit));
        settle(author, commit);
      }
    } catch (error) {
      if (state !== "Walking") return;
      failure = { error };
      end(error);
    } finally {
      reading = false;
    }
  };

  const stop = () => {
    if (state !== "Walking") return;
    controller.abort();
    end(controller.signal.reason);
    commits.return().catch(() => undefined);
  };

  if (tips.length === 0) complete();
  else if (extent === "ToTheEnd") void read();

  return {
    tips,
    latest,
    state: () => state,
    failed: () => failure !== undefined,
    stop,
    stopUnlessFinishing: () => {
      if (extent === "WhileWanted") stop();
    },
    commitOf: (email: string) => {
      if (latest.has(email) || state === "Complete")
        return Promise.resolve(latest.get(email));
      if (failure !== undefined) return Promise.reject(failure.error);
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
        void read();
      });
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

function withoutSource(slice: string) {
  return Buffer.from(slice).toString();
}

import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import { inRequest } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  isGitRejection,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  type BranchTracking,
  parseForEachRef,
  parseTracking,
  type RefFields,
} from "#server/features/repository-refs/git/parse-for-each-ref.ts";

const promptBranches = 50;
const maximumRepositories = 32;
const sharedUpstreamCommand = { timeoutMilliseconds: 120_000 };

interface ListedRefs {
  readonly fields: readonly RefFields[];
  readonly truncated: boolean;
}

interface DivergedBranch {
  readonly ref: string;
  readonly target: string;
  readonly upstream: string;
  readonly checkedOut: boolean;
}

interface Divergence {
  readonly ahead: number;
  readonly behind: number;
}

type Divergences = Map<string, Divergence | undefined>;

export type BranchTrackingReader = ReturnType<typeof acquireBranchTracking>;

export function acquireBranchTracking({
  events,
  git,
}: {
  readonly events: EnvironmentEventPublisher;
  readonly git: GitCommandRunner;
}) {
  const stopped = new AbortController();
  const repositories = new Map<
    string,
    { readonly known: Divergences; counting: Promise<void> }
  >();

  const countedRepository = (repositoryId: string) => {
    const counted = repositories.get(repositoryId) ?? {
      known: new Map(),
      counting: Promise.resolve(),
    };
    repositories.delete(repositoryId);
    repositories.set(repositoryId, counted);
    const oldest = repositories.keys().next().value;
    if (repositories.size > maximumRepositories && oldest !== undefined)
      repositories.delete(oldest);
    return counted;
  };

  const countInBackground = async (
    repository: { readonly id: string; readonly path: string },
    known: Divergences,
    branches: readonly DivergedBranch[],
  ) => {
    const current = branches.filter((branch) => known.has(pairOf(branch)));
    await countEvery(git, repository.path, current, known);
    if (current.some((branch) => known.get(pairOf(branch)) !== undefined))
      events.publishChanged([repository.id], "Refs");
  };

  return {
    read: async (
      repository: { readonly id: string; readonly path: string },
      branches: ListedRefs,
      remoteRefs: ListedRefs,
    ) => {
      const upstreams = await readUpstreamTargets(
        git,
        repository.path,
        branches,
        remoteRefs,
      );
      const diverged = divergedBranches(branches.fields, upstreams);
      const counted = countedRepository(repository.id);
      const { known } = counted;
      const pairs = new Set(diverged.map(pairOf));
      for (const pair of known.keys()) if (!pairs.has(pair)) known.delete(pair);
      const uncounted = diverged
        .filter((branch) => !known.has(pairOf(branch)))
        .sort(
          (left, right) => Number(right.checkedOut) - Number(left.checkedOut),
        );
      const later = uncounted.slice(promptBranches);
      if (later.length > 0) {
        for (const branch of later) known.set(pairOf(branch), undefined);
        counted.counting = counted.counting
          .then(() =>
            inRequest(
              {
                procedure: RepositoryRefsApi.read._tag,
                repositoryId: repository.id,
                signal: stopped.signal,
              },
              () => countInBackground(repository, known, later),
            ),
          )
          .catch(() => undefined);
      }
      await countOneByOne(
        git,
        repository.path,
        uncounted.slice(0, promptBranches),
        known,
      );
      return ([
        ,
        target = "",
        ,
        upstreamRef = "",
      ]: RefFields): BranchTracking => {
        const upstream = upstreams.get(upstreamRef);
        if (upstream === undefined) return { ahead: 0, behind: 0, gone: true };
        return upstream === target
          ? { ahead: 0, behind: 0, gone: false }
          : { ...known.get(pairOf({ target, upstream })), gone: false };
      };
    },
    close: () => stopped.abort(),
  };
}

function pairOf({
  target,
  upstream,
}: Pick<DivergedBranch, "target" | "upstream">) {
  return `${target}...${upstream}`;
}

async function readUpstreamTargets(
  git: GitCommandRunner,
  directory: string,
  branches: ListedRefs,
  remoteRefs: ListedRefs,
) {
  const targets = new Map(
    [...branches.fields, ...remoteRefs.fields].map(
      ([ref = "", target = ""]) => [ref, target],
    ),
  );
  const missing = (ref: string) =>
    (ref.startsWith("refs/heads/") && !branches.truncated) ||
    (ref.startsWith("refs/remotes/") && !remoteRefs.truncated);
  const unlisted = [
    ...new Set(branches.fields.map(([, , , upstream = ""]) => upstream)),
  ].filter((ref) => ref !== "" && !targets.has(ref) && !missing(ref));
  if (unlisted.length === 0) return targets;
  const output = await runRepositoryGit(
    git,
    directory,
    ["cat-file", "--batch-check=%(objectname)"],
    { input: `${unlisted.join("\n")}\n` },
  );
  output.split("\n").forEach((line, index) => {
    const ref = unlisted[index];
    if (ref !== undefined && /^[0-9a-f]+$/.test(line)) targets.set(ref, line);
  });
  return targets;
}

function divergedBranches(
  fields: readonly RefFields[],
  upstreams: ReadonlyMap<string, string>,
) {
  return fields.flatMap(
    ([
      ref = "",
      target = "",
      ,
      upstreamRef = "",
      worktreePath = "",
    ]): DivergedBranch[] => {
      const upstream = upstreams.get(upstreamRef);
      return upstream === undefined || upstream === target
        ? []
        : [{ ref, target, upstream, checkedOut: worktreePath !== "" }];
    },
  );
}

async function countEvery(
  git: GitCommandRunner,
  directory: string,
  branches: readonly DivergedBranch[],
  known: Divergences,
) {
  const single: DivergedBranch[] = [];
  for (const [upstream, sharing] of Map.groupBy(
    branches,
    (branch) => branch.upstream,
  ))
    if (
      sharing.length <= promptBranches ||
      !(await countAgainst(git, directory, upstream, sharing, known))
    )
      single.push(...sharing);
  for (let start = 0; start < single.length; start += promptBranches)
    await countOneByOne(
      git,
      directory,
      single.slice(start, start + promptBranches),
      known,
    );
}

async function countAgainst(
  git: GitCommandRunner,
  directory: string,
  upstream: string,
  branches: readonly DivergedBranch[],
  known: Divergences,
) {
  try {
    const output = await runRepositoryGit(
      git,
      directory,
      [
        "for-each-ref",
        `--format=%(objectname)%00%(ahead-behind:${upstream})`,
        "--stdin",
      ],
      {
        ...sharedUpstreamCommand,
        input: `${branches.map(({ ref }) => ref).join("\n")}\n`,
      },
    );
    for (const [target = "", counts = ""] of parseForEachRef(output)) {
      const [ahead = 0, behind = 0] = counts.split(" ").map(Number);
      known.set(pairOf({ target, upstream }), { ahead, behind });
    }
    return true;
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    return !isGitRejection(error);
  }
}

async function countOneByOne(
  git: GitCommandRunner,
  directory: string,
  branches: readonly DivergedBranch[],
  known: Divergences,
) {
  if (branches.length === 0) return;
  try {
    const output = await runRepositoryGit(git, directory, [
      "for-each-ref",
      "--format=%(refname)%00%(objectname)%00%(upstream:track,nobracket)",
      ...branches.map(({ ref }) => ref),
    ]);
    const counted = new Map(
      parseForEachRef(output).map(([ref = "", target, track = ""]) => [
        ref,
        { target, ...parseTracking(track) },
      ]),
    );
    for (const branch of branches) {
      const count = counted.get(branch.ref);
      known.set(
        pairOf(branch),
        count === undefined || count.gone || count.target !== branch.target
          ? undefined
          : { ahead: count.ahead, behind: count.behind },
      );
    }
  } catch (error) {
    if (!isGitFailed(error)) throw error;
    for (const branch of branches) known.set(pairOf(branch), undefined);
  }
}

import { readFile } from "node:fs/promises";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import { inRequest } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  isGitRejection,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { createHistoryLayoutCache } from "#server/features/repository-history/git/history-layout.ts";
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
  readonly upstreamRef: string;
  readonly upstream: string;
  readonly checkedOut: boolean;
}

interface Divergence {
  readonly ahead: number;
  readonly behind: number;
}

type Counts = Map<string, Divergence | "pending" | "failed">;

interface CountedRepository {
  readonly shallowBoundary: string;
  readonly counts: Counts;
  counting: Promise<void>;
}

export type BranchTrackingReader = ReturnType<typeof acquireBranchTracking>;

export function acquireBranchTracking({
  events,
  git,
}: {
  readonly events: EnvironmentEventPublisher;
  readonly git: GitCommandRunner;
}) {
  const stopped = new AbortController();
  const layout = createHistoryLayoutCache(git);
  const repositories = new Map<string, CountedRepository>();

  const countedRepository = (repositoryId: string, shallowBoundary: string) => {
    const previous = repositories.get(repositoryId);
    const counted =
      previous?.shallowBoundary === shallowBoundary
        ? previous
        : {
            shallowBoundary,
            counts: new Map(),
            counting: previous?.counting ?? Promise.resolve(),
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
    counts: Counts,
    branches: readonly DivergedBranch[],
  ) => {
    const current = branches.filter(
      (branch) => counts.get(pairOf(branch)) === "pending",
    );
    try {
      await countEvery(git, repository.path, current, counts);
    } finally {
      for (const branch of current)
        if (counts.get(pairOf(branch)) === "pending")
          counts.set(pairOf(branch), "failed");
    }
    if (current.some((branch) => countOf(counts, branch) !== undefined))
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
      const { shallowFile } = await layout(repository.path);
      const counted = countedRepository(
        repository.id,
        await readFile(shallowFile, "utf8").catch(() => ""),
      );
      const { counts } = counted;
      const pairs = new Set(diverged.map(pairOf));
      for (const pair of counts.keys())
        if (!pairs.has(pair)) counts.delete(pair);
      const uncounted = diverged
        .filter((branch) => {
          const count = counts.get(pairOf(branch));
          return (
            count === undefined || (branch.checkedOut && count === "pending")
          );
        })
        .sort(
          (left, right) => Number(right.checkedOut) - Number(left.checkedOut),
        );
      const prompt = uncounted.slice(0, promptBranches);
      const later = [
        ...uncounted.slice(promptBranches),
        ...diverged.filter((branch) => counts.get(pairOf(branch)) === "failed"),
      ];
      if (later.length > 0) {
        for (const branch of later) counts.set(pairOf(branch), "pending");
        counted.counting = counted.counting
          .then(() =>
            inRequest(
              {
                procedure: RepositoryRefsApi.read._tag,
                repositoryId: repository.id,
                signal: stopped.signal,
              },
              () => countInBackground(repository, counts, later),
            ),
          )
          .catch(() => undefined);
      }
      await countOneByOne(git, repository.path, prompt, counts);
      for (const branch of prompt)
        if (!counts.has(pairOf(branch))) counts.set(pairOf(branch), "failed");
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
          : { ...countOf(counts, { target, upstream }), gone: false };
      };
    },
    close: () => stopped.abort(),
  };
}

function countOf(
  counts: Counts,
  branch: Pick<DivergedBranch, "target" | "upstream">,
) {
  const count = counts.get(pairOf(branch));
  return typeof count === "object" ? count : undefined;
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
  return unlisted.length === 0
    ? targets
    : new Map([...targets, ...(await readTargets(git, directory, unlisted))]);
}

async function readTargets(
  git: GitCommandRunner,
  directory: string,
  refs: readonly string[],
) {
  const output = await runRepositoryGit(
    git,
    directory,
    ["cat-file", "--batch-check=%(objectname)"],
    { input: `${refs.join("\n")}\n` },
  );
  const lines = output.split("\n");
  return new Map(
    refs.flatMap((ref, index) => {
      const target = lines[index] ?? "";
      return /^[0-9a-f]+$/.test(target) ? [[ref, target] as const] : [];
    }),
  );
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
        : [
            {
              ref,
              target,
              upstreamRef,
              upstream,
              checkedOut: worktreePath !== "",
            },
          ];
    },
  );
}

async function countEvery(
  git: GitCommandRunner,
  directory: string,
  branches: readonly DivergedBranch[],
  counts: Counts,
) {
  const single: DivergedBranch[] = [];
  for (const [upstream, sharing] of Map.groupBy(
    branches,
    (branch) => branch.upstream,
  ))
    if (
      sharing.length <= promptBranches ||
      !(await countAgainst(git, directory, upstream, sharing, counts))
    )
      single.push(...sharing);
  for (let start = 0; start < single.length; start += promptBranches)
    await countOneByOne(
      git,
      directory,
      single.slice(start, start + promptBranches),
      counts,
    );
}

async function countAgainst(
  git: GitCommandRunner,
  directory: string,
  upstream: string,
  branches: readonly DivergedBranch[],
  counts: Counts,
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
    for (const [target = "", count = ""] of parseForEachRef(output)) {
      const [ahead = 0, behind = 0] = count.split(" ").map(Number);
      counts.set(pairOf({ target, upstream }), { ahead, behind });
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
  counts: Counts,
) {
  if (branches.length === 0) return;
  try {
    const output = await runRepositoryGit(git, directory, [
      "for-each-ref",
      "--format=%(refname)%00%(upstream)%00%(upstream:track,nobracket)",
      ...branches.map(({ ref }) => ref),
    ]);
    const tracks = new Map(
      parseForEachRef(output).map(([ref = "", upstreamRef, track = ""]) => [
        ref,
        { upstreamRef, ...parseTracking(track) },
      ]),
    );
    const targets = await readTargets(
      git,
      directory,
      branches.flatMap(({ ref, upstreamRef }) => [ref, upstreamRef]),
    );
    for (const branch of branches) {
      const track = tracks.get(branch.ref);
      if (
        track === undefined ||
        track.gone ||
        track.upstreamRef !== branch.upstreamRef ||
        targets.get(branch.ref) !== branch.target ||
        targets.get(branch.upstreamRef) !== branch.upstream
      )
        continue;
      counts.set(pairOf(branch), { ahead: track.ahead, behind: track.behind });
    }
  } catch (error) {
    if (!isGitFailed(error)) throw error;
  }
}

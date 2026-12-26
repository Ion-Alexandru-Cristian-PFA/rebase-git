import type { RepositoryHistoryTips } from "#contracts/repository-history/repository-history.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
  streamRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { parseHistoryOutput } from "#server/features/repository-history/git/history-failures.ts";
import type { GitObjectFormat } from "#server/features/repository-history/git/history-layout.ts";
import {
  createGitHistoryBatchParser,
  gitHistoryFormat,
} from "#server/features/repository-history/git/parse-git-history.ts";
import { restoreShallowCommitParents } from "#server/features/repository-history/git/shallow-repository-history.ts";

const batchSize = 256;
const previewSize = 256;
const maximumBatchCharacters = 4 * 1_048_576;
const traversalTimeoutMilliseconds = 30 * 60_000;
const packedGitArguments = [
  "-c",
  "core.packedGitLimit=32m",
  "-c",
  "core.packedGitWindowSize=16m",
];

interface HistoryTraversal {
  readonly roots: readonly string[];
  readonly knownTips: readonly string[];
  readonly objectFormat: GitObjectFormat;
  readonly shallowOids: readonly string[];
}

export async function* streamRepositoryHistory(
  git: GitCommandRunner,
  repositoryPath: string,
  { roots, knownTips, objectFormat, shallowOids }: HistoryTraversal,
) {
  const known = new Set(knownTips);
  const unknown = roots.filter((oid) => !known.has(oid));
  if (unknown.length === 0) return;
  const excluded = await existingCommits(git, repositoryPath, knownTips);
  const shallow = new Set(shallowOids);
  for await (const commits of logCommits(
    git,
    repositoryPath,
    objectFormat,
    ["--topo-order"],
    [...unknown, ...excluded.map((oid) => `^${oid}`)],
  ))
    yield await restoreShallowCommitParents(
      git,
      repositoryPath,
      commits,
      shallow,
    );
}

export async function* previewRepositoryHistory(
  git: GitCommandRunner,
  repositoryPath: string,
  {
    objectFormat,
    refTargets,
    shallowOids,
  }: Pick<RepositoryHistoryTips, "objectFormat" | "refTargets" | "shallowOids">,
) {
  const heads = refTargets.flatMap(({ type, oid }) =>
    type === "head" ? [oid] : [],
  );
  if (heads.length === 0) return;
  const shallow = new Set(shallowOids);
  for await (const commits of logCommits(
    git,
    repositoryPath,
    objectFormat,
    ["--first-parent", `--max-count=${previewSize}`],
    heads,
  ))
    yield await restoreShallowCommitParents(
      git,
      repositoryPath,
      commits,
      shallow,
    );
}

async function existingCommits(
  git: GitCommandRunner,
  repositoryPath: string,
  oids: readonly string[],
) {
  if (oids.length === 0) return [];
  const output = await runRepositoryGit(
    git,
    repositoryPath,
    ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
    { input: `${oids.join("\n")}\n`, maxOutputBytes: 8 * 1_048_576 },
  );
  return output
    .split("\n")
    .flatMap((line) =>
      line.endsWith(" commit") ? [line.slice(0, line.indexOf(" "))] : [],
    );
}

async function* logCommits(
  git: GitCommandRunner,
  repositoryPath: string,
  objectFormat: GitObjectFormat,
  walk: readonly string[],
  revisions: readonly string[],
) {
  const parser = createGitHistoryBatchParser(
    objectFormat,
    batchSize,
    maximumBatchCharacters,
  );
  const output = streamRepositoryGit(
    git,
    repositoryPath,
    [
      "log",
      "--stdin",
      ...walk,
      "--no-show-signature",
      `--format=${gitHistoryFormat}`,
      "-z",
      "--",
    ],
    {
      globalArguments: packedGitArguments,
      input: `${revisions.join("\n")}\n`,
      timeoutMilliseconds: traversalTimeoutMilliseconds,
    },
  );
  for await (const chunk of output)
    yield* parseHistoryOutput(() => parser.accept(chunk));
  yield* parseHistoryOutput(() => parser.finish());
}

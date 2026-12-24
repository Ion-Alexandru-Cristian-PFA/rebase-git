import type {
  RepositoryHistoryRefTarget,
  RepositoryHistoryTips,
} from "#contracts/repository-history/repository-history.contract.ts";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  type GitObjectFormat,
  type HistoryLayoutRead,
  isGitObjectId,
} from "#server/features/repository-history/git/history-layout.ts";
import { readShallowHistoryOids } from "#server/features/repository-history/git/shallow-repository-history.ts";
import type { RefFields } from "#server/features/repository-refs/git/parse-for-each-ref.ts";
import {
  listRefs,
  shownRefs,
} from "#server/features/repository-refs/git/read-repository-refs.ts";

const maximumRefs = Object.values(shownRefs).reduce(
  (total, { limit }) => total + limit,
  0,
);
const maximumStashRoots = 1_000;
const maximumReflogRoots = 10_000;
const maximumRoots = 40_512;
const maximumReflogRootsBytes = 1_048_576;
const refFormat = [
  "%(refname)",
  "%(objectname)",
  "%(objecttype)",
  "%(*objectname)",
  "%(*objecttype)",
  "%(symref)",
].join("%00");

export async function readHistoryTips(
  git: GitCommandRunner,
  repositoryPath: string,
  readLayout: HistoryLayoutRead,
): Promise<RepositoryHistoryTips> {
  const layout = readLayout(repositoryPath);
  const refs = listHistoryRefs(git, repositoryPath);
  const [
    { objectFormat },
    shallowOids,
    refFields,
    stashOutput,
    worktreesOutput,
    reflogOutput,
  ] = await Promise.all([
    layout,
    layout.then(({ shallowFile, objectFormat }) =>
      readShallowHistoryOids(shallowFile, objectFormat),
    ),
    refs,
    refs.then((fields) =>
      fields.some(([name]) => name === "refs/stash")
        ? runRepositoryGit(git, repositoryPath, [
            "reflog",
            "show",
            "--format=%H",
            `--max-count=${maximumStashRoots}`,
            "refs/stash",
          ])
        : "",
    ),
    runRepositoryGit(git, repositoryPath, [
      "worktree",
      "list",
      "--porcelain",
      "-z",
    ]),
    runRepositoryGit(
      git,
      repositoryPath,
      [
        "rev-list",
        "--reflog",
        "--no-walk",
        `--max-count=${maximumReflogRoots}`,
      ],
      { exitCodes: [0, 129], maxOutputBytes: maximumReflogRootsBytes },
    ).catch(() => ""),
  ]);
  const refTargets = parseSnapshotRefs(refFields, objectFormat);
  const worktreeHeads = parseWorktreeHeads(worktreesOutput, objectFormat);
  const rootOids = [
    ...new Set([
      ...worktreeHeads,
      ...refTargets.map((target) => target.oid),
      ...parseOids(stashOutput, objectFormat),
      ...parseOids(reflogOutput, objectFormat),
    ]),
  ]
    .slice(0, maximumRoots)
    .sort();
  const targets = [
    ...refTargets,
    ...worktreeHeads.map((oid, index) => ({
      name: index === 0 ? "HEAD" : `HEAD (${index + 1})`,
      oid,
      type: "head" as const,
    })),
  ].sort(
    (left, right) =>
      compareRefNames(left.type, right.type) ||
      compareRefNames(left.name, right.name),
  );
  return {
    _tag: "RepositoryHistoryTips",
    objectFormat,
    refTargets: targets,
    rootOids,
    shallowOids,
  };
}

async function listHistoryRefs(git: GitCommandRunner, directory: string) {
  const all = await listRefs(git, directory, refFormat, {
    limit: maximumRefs,
    patterns: ["refs/heads", "refs/remotes", "refs/tags", "refs/stash"],
    sort: [],
  });
  if (!all.truncated) return all.fields;
  const shown = await Promise.all(
    [
      ...Object.values(shownRefs),
      { limit: 1, patterns: ["refs/stash"], sort: [] },
    ].map((namespace) => listRefs(git, directory, refFormat, namespace)),
  );
  return shown.flatMap(({ fields }) => fields);
}

function compareRefNames(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function parseSnapshotRefs(
  fields: readonly RefFields[],
  objectFormat: GitObjectFormat,
): RepositoryHistoryRefTarget[] {
  const refs: RepositoryHistoryRefTarget[] = [];
  for (const [
    name,
    oid,
    objectType,
    peeledOid,
    peeledType,
    symbolicTarget,
  ] of fields) {
    if (name === undefined || symbolicTarget !== "") {
      continue;
    }
    const target =
      objectType === "commit"
        ? oid
        : peeledType === "commit"
          ? peeledOid
          : undefined;
    if (target === undefined || !isGitObjectId(target, objectFormat)) {
      continue;
    }
    if (name.startsWith("refs/heads/")) {
      refs.push({ name: name.slice(11), oid: target, type: "branch" });
    } else if (name.startsWith("refs/remotes/")) {
      refs.push({
        name: name.slice(13),
        oid: target,
        type: "remote-branch",
      });
    } else if (name.startsWith("refs/tags/")) {
      refs.push({ name: name.slice(10), oid: target, type: "tag" });
    }
  }
  return refs;
}

function parseWorktreeHeads(output: string, objectFormat: GitObjectFormat) {
  return output
    .split("\0")
    .filter((field) => field.startsWith("HEAD "))
    .map((field) => field.slice(5))
    .filter((oid) => isGitObjectId(oid, objectFormat) && /[^0]/.test(oid));
}

function parseOids(output: string, objectFormat: GitObjectFormat) {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((oid) => isGitObjectId(oid, objectFormat));
}

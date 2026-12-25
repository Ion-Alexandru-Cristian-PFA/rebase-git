import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { isMissingPath } from "#server/error-inspection.ts";
import {
  commitLines,
  exitCodeOf,
  readIndexTree,
  requireLanded,
  runChange,
} from "#server/features/repository-operations/operation-outcome.ts";

type SequenceKind = "cherry-pick" | "revert";

interface PausedSequence {
  readonly remaining: readonly string[];
  readonly mainline: number | null;
  readonly staged: boolean;
}

const todoCommit =
  /^(?:pick|p|revert|reword|r|edit|e|squash|s|fixup|f|merge|m)\s+(?:-[cC]\s+)?([0-9a-f]+)\b/;

export async function continueStagedSequence(
  git: GitCommandRunner,
  directory: string,
  kind: SequenceKind,
  { remaining, mainline }: PausedSequence,
) {
  await runRepositoryGit(git, directory, [kind, "--quit"]);
  if (remaining.length === 0) return;
  const index = await readIndexTree(git, directory);
  const exit = await runChange(git, {
    directory,
    arguments: [
      kind,
      "--no-commit",
      ...(mainline === null ? [] : ["-m", String(mainline)]),
      "--stdin",
    ],
    input: sequenceInput(remaining, true),
  });
  if (exitCodeOf(exit) !== 0 && (await hasUnmergedPaths(git, directory)))
    return;
  await requireLanded(
    exit,
    async () => (await readIndexTree(git, directory)) !== index,
  );
  if (kind === "revert")
    await runRepositoryGit(git, directory, ["revert", "--quit"]);
}

export function sequenceInput(commits: readonly string[], recorded: boolean) {
  const alone = recorded && commits.length === 1;
  return commitLines(alone ? [...commits, ...commits] : commits);
}

export async function readPausedSequence(
  git: GitCommandRunner,
  directory: string,
  kind: SequenceKind | "rebase",
): Promise<PausedSequence> {
  const rebasing = kind === "rebase";
  const [todo = "", options = ""] = await readGitFiles(
    git,
    directory,
    rebasing
      ? ["rebase-merge/git-rebase-todo"]
      : ["sequencer/todo", "sequencer/opts"],
  );
  const commits = todo
    .split("\n")
    .flatMap((line) => todoCommit.exec(line)?.[1] ?? []);
  const mainline = /mainline\s*=\s*(\d+)/.exec(options)?.[1];
  return {
    remaining: rebasing ? commits : commits.slice(1),
    mainline: rebasing ? 1 : mainline === undefined ? null : Number(mainline),
    staged: /no-commit\s*=\s*true/.test(options),
  };
}

async function readGitFiles(
  git: GitCommandRunner,
  directory: string,
  names: readonly string[],
) {
  const paths = await gitPaths(git, directory, names);
  return Promise.all(
    paths.map((path) =>
      readFile(path, "utf8").catch((error: unknown) => {
        if (isMissingPath(error)) return "";
        throw error;
      }),
    ),
  );
}

export async function gitPaths(
  git: GitCommandRunner,
  directory: string,
  names: readonly string[],
) {
  const paths = await runRepositoryGit(git, directory, [
    "rev-parse",
    ...names.flatMap((name) => ["--git-path", name]),
  ]);
  return paths
    .trim()
    .split("\n")
    .map((path) => resolve(directory, path));
}

async function hasUnmergedPaths(git: GitCommandRunner, directory: string) {
  const unmerged = await runRepositoryGit(git, directory, [
    "ls-files",
    "--unmerged",
  ]);
  return unmerged.length > 0;
}

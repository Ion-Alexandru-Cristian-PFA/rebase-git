import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  commitLines,
  exitCodeOf,
  readIndexTree,
  requireLanded,
  runChange,
} from "#server/features/repository-operations/operation-outcome.ts";

type SequenceKind = "cherry-pick" | "revert";

export async function continueStagedSequence(
  git: GitCommandRunner,
  directory: string,
  kind: SequenceKind,
) {
  const sequencer = await readStagedSequencer(git, directory);
  if (sequencer === undefined) return false;
  await runRepositoryGit(git, directory, [kind, "--quit"]);
  const { remaining, mainline } = sequencer;
  if (remaining.length === 0) return true;
  const index = await readIndexTree(git, directory);
  const exit = await runChange(git, {
    directory,
    arguments: [
      kind,
      "--no-commit",
      ...(mainline === null ? [] : ["-m", mainline]),
      "--stdin",
    ],
    input: sequenceInput(remaining, true),
  });
  if (exitCodeOf(exit) !== 0 && (await hasUnmergedPaths(git, directory)))
    return true;
  await requireLanded(
    exit,
    async () => (await readIndexTree(git, directory)) !== index,
  );
  if (kind === "revert")
    await runRepositoryGit(git, directory, ["revert", "--quit"]);
  return true;
}

export function sequenceInput(commits: readonly string[], recorded: boolean) {
  const alone = recorded && commits.length === 1;
  return commitLines(alone ? [...commits, ...commits] : commits);
}

async function readStagedSequencer(git: GitCommandRunner, directory: string) {
  const path = resolve(
    directory,
    (
      await runRepositoryGit(git, directory, [
        "rev-parse",
        "--git-path",
        "sequencer",
      ])
    ).trim(),
  );
  const [options, todo] = await Promise.all([
    readFile(join(path, "opts"), "utf8"),
    readFile(join(path, "todo"), "utf8"),
  ]).catch(() => [null, null] as const);
  if (options === null || todo === null) return undefined;
  if (!/no-commit\s*=\s*true/.test(options)) return undefined;
  return {
    mainline: /mainline\s*=\s*(\d+)/.exec(options)?.[1] ?? null,
    remaining: todo
      .split("\n")
      .flatMap((line) => /^(?:pick|p|revert)\s+(\S+)/.exec(line)?.[1] ?? [])
      .slice(1),
  };
}

async function hasUnmergedPaths(git: GitCommandRunner, directory: string) {
  const unmerged = await runRepositoryGit(git, directory, [
    "ls-files",
    "--unmerged",
  ]);
  return unmerged.length > 0;
}

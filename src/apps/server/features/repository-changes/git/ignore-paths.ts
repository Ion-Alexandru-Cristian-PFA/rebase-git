import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix } from "node:path";
import {
  changesFailed,
  type IgnorePaths,
  type IgnoreRule,
  type IgnoreTarget,
  ignoreTracked,
  type ReadIgnoreRule,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { uninterruptible } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  fullListing,
  type GitCommandOptions,
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { hiddenFiles } from "#server/features/repository-changes/git/blocking-files.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import {
  argumentGroups,
  safeChangePath,
  safeChangePaths,
} from "#server/features/repository-changes/git/change-files.ts";

export async function ignorePaths(
  git: GitCommandRunner,
  index: GitCommandOptions,
  command: IgnorePaths,
) {
  const directory = command.worktreePath;
  const paths = [...new Set(command.paths)];
  const pathspecs = paths.map((path) => path.replace(/\/+$/, ""));
  if (paths.some((path) => /[\r\n]/.test(path)))
    throw changesFailed(
      "Unsupported",
      "Git can't ignore a name with a line break.",
    );
  await safeChangePaths(directory, paths);
  const tracked = await trackedFiles(git, index, directory, pathspecs);
  const [first] = tracked;
  if (first !== undefined && !command.untrack)
    throw ignoreTracked(first, tracked.length);
  const untracked = `${pathspecs.join("\0")}\0`;
  if (await stagesUnseenEdits(git, index, directory, tracked))
    throw stagedEditsLost();
  if (tracked.length > 0)
    await runRepositoryGit(git, directory, [...untrackArguments, "--dry-run"], {
      ...index,
      input: untracked,
    }).catch((error: unknown) => {
      throw isGitFailed(error) && error.reason === "Failed"
        ? stagedEditsLost()
        : error;
    });
  const target = command.target;
  const file = target === null ? null : await ruleFile(git, directory, target);
  const { extension } = command;
  const rules =
    extension === undefined
      ? paths.map(ignoreRule)
      : [`*${escapeRule(extension)}`];
  await uninterruptible(async () => {
    if (file !== null) await changeIo(() => appendRules(file, rules));
    if (tracked.length === 0) return;
    await runRepositoryGit(git, directory, [...untrackArguments, "--force"], {
      ...index,
      input: untracked,
    });
  });
}

const untrackArguments = [
  "rm",
  "-r",
  "--cached",
  "--quiet",
  "--ignore-unmatch",
  "--pathspec-from-file=-",
  "--pathspec-file-nul",
];

function stagedEditsLost() {
  return changesFailed(
    "Conflict",
    "Untracking would drop staged edits that are not in the file on disk. Commit or unstage them first.",
  );
}

async function stagesUnseenEdits(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  tracked: readonly string[],
) {
  const changed = async (paths: readonly string[], ...args: string[]) => {
    const outputs: string[] = [];
    for (const group of argumentGroups(paths))
      outputs.push(
        await runRepositoryGit(
          git,
          directory,
          [
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            ...args,
            "--",
            ...group,
          ],
          { ...index, ...fullListing },
        ),
      );
    return outputs.flatMap((output) => output.split("\0")).filter(Boolean);
  };
  if (tracked.length === 0) return false;
  const listed = new Set(tracked);
  const [missing, hidden] = await Promise.all([
    changed(tracked, "--diff-filter=D"),
    hiddenFiles(git, directory),
  ]);
  const unseen = [...missing, ...hidden.filter((path) => listed.has(path))];
  return (await changed(unseen, "--cached")).length > 0;
}

export async function readIgnoreRule(
  git: GitCommandRunner,
  { worktreePath, path, includeTracked }: ReadIgnoreRule,
) {
  await safeChangePath(worktreePath, path);
  const output = await runRepositoryGit(
    git,
    worktreePath,
    [
      "check-ignore",
      "-z",
      "--verbose",
      ...(includeTracked ? ["--no-index"] : []),
      "--stdin",
    ],
    { input: `./${path}\0`, exitCodes: [0, 1], literalPathspecs: false },
  );
  const [file, line, pattern] = output.split("\0");
  if (!file || !pattern || pattern.startsWith("!")) return null;
  return {
    pattern,
    line: Number(line),
    ...ruleSource(posix.normalize(separators(file))),
  } satisfies IgnoreRule;
}

function ruleSource(file: string): Pick<IgnoreRule, "file" | "inWorktree"> {
  if (file === ".git/info/exclude" || file.endsWith("/.git/info/exclude"))
    return { file: ".git/info/exclude", inWorktree: false };
  if (
    !isAbsolute(file) &&
    !file.startsWith("../") &&
    (file === ".gitignore" || file.endsWith("/.gitignore"))
  )
    return { file, inWorktree: true };
  const home = `${separators(homedir())}/`;
  return {
    file: file.startsWith(home) ? `~/${file.slice(home.length)}` : file,
    inWorktree: false,
  };
}

function separators(path: string) {
  return process.platform === "win32" ? path.replaceAll("\\", "/") : path;
}

function ignoreRule(path: string) {
  const folder = path.endsWith("/");
  return `/${escapeRule(path.replace(/\/+$/, ""))}${folder ? "/" : ""}`;
}

function escapeRule(name: string) {
  return name
    .replace(/[\\*?[]/g, "\\$&")
    .replace(/ +$/, (spaces) => spaces.replaceAll(" ", "\\ "));
}

async function trackedFiles(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  pathspecs: readonly string[],
) {
  const outputs: string[] = [];
  for (const group of argumentGroups(pathspecs))
    outputs.push(
      await runRepositoryGit(
        git,
        directory,
        ["ls-files", "-z", "--", ...group],
        {
          ...index,
          ...fullListing,
        },
      ),
    );
  return [
    ...new Set(outputs.flatMap((output) => output.split("\0")).filter(Boolean)),
  ];
}

async function ruleFile(
  git: GitCommandRunner,
  directory: string,
  target: IgnoreTarget,
) {
  if (target === "repository") return join(directory, ".gitignore");
  return (
    await runRepositoryGit(git, directory, [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "info/exclude",
    ])
  ).trim();
}

async function appendRules(file: string, rules: readonly string[]) {
  const current = await readFile(file, "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    },
  );
  const newline = current.includes("\r\n") ? "\r\n" : "\n";
  const present = new Set(current.split(/\r?\n/));
  const added = [...new Set(rules)].filter((rule) => !present.has(rule));
  if (added.length === 0) return;
  const separator = current === "" || current.endsWith("\n") ? "" : newline;
  await mkdir(dirname(file), { recursive: true });
  await appendFile(
    file,
    `${separator}${added.map((rule) => `${rule}${newline}`).join("")}`,
  );
}

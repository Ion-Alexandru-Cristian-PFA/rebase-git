import { createTwoFilesPatch, diffLines } from "diff";
import {
  type ChangesFailure,
  changesFailed,
  type MutateChanges,
  type RepositoryChanges,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import {
  type GitCommandOptions,
  type GitCommandRunner,
  isGitFailed,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  filesOnDisk,
  parentFolders,
  requireEditsSaved,
  requireNothingInTheWay,
  requireWholeReplacements,
} from "#server/features/repository-changes/git/blocking-files.ts";
import {
  gitSwitch,
  removeCreatedFiles,
  safeChangePaths,
} from "#server/features/repository-changes/git/change-files.ts";
import {
  applyPatchFile,
  withPatch,
} from "#server/features/repository-changes/git/change-patches.ts";
import {
  changedEntries,
  writeIndexEntries,
} from "#server/features/repository-changes/git/index-entries.ts";
import {
  readChangeDiff,
  requireSafeLineEndings,
} from "#server/features/repository-changes/git/read-change-diff.ts";

type Verify = () => Promise<void>;

export async function planChanges(
  git: GitCommandRunner,
  index: GitCommandOptions,
  command: MutateChanges,
  { snapshot, base }: { snapshot: RepositoryChanges; base: string },
  lfsInstalled: boolean,
) {
  if (
    (command.action === "stage" && command.section !== "unstaged") ||
    (command.action === "unstage" && command.section !== "staged")
  )
    throw changesFailed(
      "Unsupported",
      "This action does not match the selected section.",
    );
  const files = snapshot[command.section];
  const selection = command.selection;
  const paths =
    selection._tag === "All"
      ? files.filter((file) => file.status !== "U").map((file) => file.path)
      : selection._tag === "Files"
        ? [...new Set(selection.paths)]
        : [selection.path];
  if (paths.length === 0)
    return { touched: [], intentToAdd: [], apply: async () => {} };
  const byPath = new Map(files.map((file) => [file.path, file]));
  for (const path of paths) {
    const file = byPath.get(path);
    if (file === undefined)
      throw changesFailed(
        "Stale",
        "A selected file has changed. Review the changes and try again.",
      );
    if (file.lfs && !lfsInstalled && command.action !== "unstage")
      throw changesFailed("Unsupported", "Git LFS isn't installed.");
    if (
      file.lfs &&
      selection._tag === "Lines" &&
      (command.action !== "discard" || command.section === "staged")
    )
      throw wholeFileOnly();
    if (file.status === "U" && command.action !== "stage")
      throw changesFailed(
        "Conflict",
        "Resolve this file's merge conflict before unstaging or discarding it.",
      );
  }
  const sources = renameSources(files, paths);
  const touched = [...paths, ...sources];
  const unreadable = touched.find((path) => path.includes("\ufffd"));
  if (unreadable !== undefined)
    throw changesFailed(
      "Unsupported",
      `The name of ${unreadable} is not UTF-8. Use Git in a terminal for this file.`,
    );
  await safeChangePaths(command.worktreePath, paths);
  const unstagedDiscard =
    command.action === "discard" && command.section === "unstaged";
  const intentToAdd =
    unstagedDiscard && selection._tag !== "Lines"
      ? paths.filter((path) => byPath.get(path)?.status === "A")
      : [];
  if (command.section === "staged")
    requireWholeReplacements(command.action, files, touched);
  if (command.action === "discard") {
    await requireNothingInTheWay(git, command.worktreePath, index, {
      source: unstagedDiscard ? null : base,
      restored: touched.filter(
        (path) => !["?", "A", "R"].includes(byPath.get(path)?.status ?? "D"),
      ),
      selected: touched,
    });
  }
  return {
    touched,
    intentToAdd,
    apply: async (verify: Verify) => {
      await applyMutation(
        git,
        index,
        command,
        { snapshot, base },
        { paths, sources },
        verify,
      );
      if (command.action === "unstage")
        await keepIgnoredFiles(
          git,
          index,
          command.worktreePath,
          paths.filter((path) =>
            ["A", "R"].includes(byPath.get(path)?.status ?? ""),
          ),
        );
      if (intentToAdd.length > 0)
        await runRepositoryGit(
          git,
          command.worktreePath,
          ["update-index", "-z", "--force-remove", "--stdin"],
          { ...index, input: `${intentToAdd.join("\0")}\0` },
        );
    },
  };
}

async function keepIgnoredFiles(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  paths: readonly string[],
) {
  const created = await filesOnDisk(directory, paths);
  if (created.length === 0) return;
  const sparse = await gitSwitch(git, directory, "core.sparseCheckout");
  const ignored = await runRepositoryGit(
    git,
    directory,
    ["check-ignore", ...(sparse ? [] : ["--no-index"]), "-z", "--stdin"],
    {
      ...index,
      input: created.map((path) => `./${path}\0`).join(""),
      exitCodes: [0, 1],
      literalPathspecs: false,
    },
  );
  await pathspecGit(
    git,
    index,
    directory,
    ["add", "--force", "--intent-to-add"],
    ignored
      .split("\0")
      .filter(Boolean)
      .map((path) => path.slice("./".length)),
  );
}

async function applyMutation(
  git: GitCommandRunner,
  index: GitCommandOptions,
  command: MutateChanges,
  { snapshot, base }: { snapshot: RepositoryChanges; base: string },
  { paths, sources }: { paths: readonly string[]; sources: readonly string[] },
  verify: Verify,
) {
  const selection = command.selection;
  if (selection._tag === "Lines") {
    const diff = await readChangeDiff(
      git,
      {
        ...command,
        path: selection.path,
        previousPath: sources[0] ?? null,
        whole: true,
      },
      base,
      index,
    );
    if (diff.revision !== selection.revision) throw linesMoved;
    if (diff.kind !== "text") throw wholeFileOnly();
    const reverse = command.action !== "stage";
    const target = selectedLinesText(diff, selection.lines, reverse);
    const current = reverse ? diff.after : diff.before;
    const destination =
      target === "" && (reverse ? diff.before : diff.after) === null
        ? null
        : target;
    const added = command.action === "stage" && current === null;
    const patch = contentPatch(diff, added ? "" : current, destination);
    if (command.section === "unstaged")
      await requireSafeLineEndings(
        git,
        index,
        command.worktreePath,
        selection.path,
      );
    await verify();
    if (added)
      await pathspecGit(
        git,
        index,
        command.worktreePath,
        ["add", "--intent-to-add"],
        paths,
      );
    await applyChangePatch(git, index, command, patch);
    return;
  }
  if (command.action === "stage") {
    const selected = new Set(paths);
    await stageFiles(
      git,
      index,
      command.worktreePath,
      snapshot.unstaged.filter(({ path }) => selected.has(path)),
    );
    return;
  }
  if (command.action === "unstage") {
    await unstageFiles(git, index, command.worktreePath, base, [
      ...paths,
      ...sources,
    ]);
    return;
  }
  await discardFiles(
    git,
    index,
    command,
    { snapshot, base },
    { paths, sources },
    verify,
  );
}

async function stageFiles(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  files: RepositoryChanges["unstaged"],
) {
  const [sparse, ignoreCase] = await Promise.all([
    gitSwitch(git, directory, "core.sparseCheckout"),
    gitSwitch(git, directory, "core.ignoreCase"),
  ]);
  const deleted: string[] = [];
  const written: string[] = [];
  const checkedByGit: string[] = [];
  for (const { path, status } of files)
    if (sparse) checkedByGit.push(path);
    else if (status === "D") deleted.push(path);
    else if (
      status === "M" ||
      (status === "?" && !ignoreCase && !path.endsWith("/"))
    )
      written.push(path);
    else checkedByGit.push(path);
  await writeIndexEntries(
    git,
    directory,
    index,
    new Map(deleted.map((path) => [path, null])),
  );
  if (written.length > 0)
    await runRepositoryGit(
      git,
      directory,
      ["update-index", "--add", "--remove", "--replace", "-z", "--stdin"],
      { ...index, input: `${written.join("\0")}\0` },
    );
  await pathspecGit(git, index, directory, ["add"], checkedByGit);
}

async function unstageFiles(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  base: string,
  paths: readonly string[],
) {
  if (await gitSwitch(git, directory, "core.sparseCheckout")) {
    await pathspecGit(
      git,
      index,
      directory,
      ["restore", `--source=${base}`, "--staged"],
      paths,
    );
    return;
  }
  const selected = new Set(paths);
  const staged = await changedEntries(
    git,
    directory,
    ["--cached", base],
    index,
  );
  await writeIndexEntries(
    git,
    directory,
    index,
    new Map(
      staged.flatMap(({ path, from }) =>
        selected.has(path) ? [[path, from] as const] : [],
      ),
    ),
  );
}

function wholeFileOnly() {
  return changesFailed(
    "Unsupported",
    "This file supports whole-file actions only.",
  );
}

function selectedLinesText(
  diff: ChangeDiff,
  lines: readonly string[],
  reverse: boolean,
) {
  try {
    return selectedChangeText(
      diff.before ?? "",
      diff.after ?? "",
      lines,
      reverse,
    );
  } catch {
    throw changesFailed(
      "Stale",
      "The selected lines no longer match the file.",
    );
  }
}

async function discardFiles(
  git: GitCommandRunner,
  index: GitCommandOptions,
  command: MutateChanges,
  { snapshot, base }: { snapshot: RepositoryChanges; base: string },
  { paths, sources }: { paths: readonly string[]; sources: readonly string[] },
  verify: Verify,
) {
  const directory = command.worktreePath;
  const unstaged = new Map(
    snapshot.unstaged.map((file) => [file.path, file.status]),
  );
  if (command.section === "unstaged") {
    const created = new Set(
      paths.filter((path) => {
        const status = unstaged.get(path);
        return status === "?" || status === "A";
      }),
    );
    await verify();
    await removeCreatedFiles(directory, [...created]);
    await pathspecGit(
      git,
      index,
      directory,
      ["restore", "--worktree", "--no-recurse-submodules"],
      paths.filter((path) => !created.has(path)),
    );
    return;
  }
  await requireEditsSaved(git, directory, snapshot.staged, paths);
  const edited = paths.filter((path) => unstaged.has(path));
  await withPatch(
    git,
    directory,
    ["--cached", base],
    edited,
    async (patchFile) => {
      await verify();
      if (patchFile === null) return;
      for (const target of [["--cached"], []])
        await applyPatchFile(
          git,
          directory,
          ["--reverse", ...target],
          patchFile,
          index,
        ).catch(refusedAs(overlapsUnstaged));
    },
    index,
  );
  const restore = [
    "restore",
    `--source=${base}`,
    "--staged",
    "--worktree",
    "--no-recurse-submodules",
  ];
  await pathspecGit(
    git,
    index,
    directory,
    restore,
    paths.filter((path) => !unstaged.has(path)),
  );
  await pathspecGit(git, index, directory, restore, sources);
}

function renameSources(
  files: RepositoryChanges["staged"],
  paths: readonly string[],
) {
  const selected = new Set(paths);
  return files.flatMap((file) =>
    file.previousPath !== null && selected.has(file.path)
      ? [file.previousPath]
      : [],
  );
}

async function pathspecGit(
  git: GitCommandRunner,
  index: GitCommandOptions,
  directory: string,
  args: readonly string[],
  paths: readonly string[],
) {
  if (paths.length === 0) return;
  const listed = new Set(paths);
  const topmost = paths.filter(
    (path) => !parentFolders(path).some((folder) => listed.has(folder)),
  );
  await runRepositoryGit(
    git,
    directory,
    [...args, "--pathspec-from-file=-", "--pathspec-file-nul"],
    { ...index, input: `${topmost.join("\0")}\0` },
  );
}

function contentPatch(
  diff: ChangeDiff,
  before: string | null,
  after: string | null,
) {
  return createTwoFilesPatch(
    before === null ? "/dev/null" : `a/${diff.path}`,
    after === null ? "/dev/null" : `b/${diff.path}`,
    before ?? "",
    after ?? "",
    "",
    "",
    { context: 3 },
  );
}

async function applyChangePatch(
  git: GitCommandRunner,
  index: GitCommandOptions,
  command: MutateChanges,
  patch: string,
) {
  const apply = (extra: readonly string[], refusal: ChangesFailure) =>
    runRepositoryGit(
      git,
      command.worktreePath,
      ["apply", "--whitespace=nowarn", ...extra],
      { ...index, input: patch },
    ).catch(refusedAs(refusal));
  if (command.action === "discard" && command.section === "unstaged") {
    await apply([], linesMoved);
    return;
  }
  await apply(["--cached"], linesMoved);
  if (command.action === "discard") await apply([], overlapsUnstaged);
}

const linesMoved = changesFailed(
  "Stale",
  "The file changed since these lines were selected. Review the updated diff.",
);

const overlapsUnstaged = changesFailed(
  "Conflict",
  "These changes overlap unstaged edits. Stage or discard the unstaged edits first.",
);

function refusedAs(refusal: ChangesFailure) {
  return (error: unknown): never => {
    throw isGitFailed(error) ? refusal : error;
  };
}

export function selectedChangeText(
  before: string,
  after: string,
  lines: readonly string[],
  reverse: boolean,
) {
  const selected = new Set(lines);
  const found = new Set<string>();
  const output: string[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const change of diffLines(before, after)) {
    for (const line of change.value.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      const id = change.removed ? `-${oldLine}` : `+${newLine}`;
      const changed = change.added || change.removed;
      const chosen = changed && selected.has(id);
      if (chosen) found.add(id);
      if (
        !changed ||
        (reverse
          ? change.removed
            ? chosen
            : !chosen
          : change.added
            ? chosen
            : !chosen)
      )
        output.push(line);
      if (!change.added) oldLine++;
      if (!change.removed) newLine++;
    }
  }
  if (found.size !== selected.size || found.size === 0)
    throw new Error(
      "The selected lines have changed. Review the diff and select them again.",
    );
  return output.join("");
}

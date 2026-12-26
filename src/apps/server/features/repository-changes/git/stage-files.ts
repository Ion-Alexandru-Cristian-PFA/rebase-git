import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import {
  filesOnDisk,
  parentFolders,
} from "#server/features/repository-changes/git/blocking-files.ts";
import { gitSwitch } from "#server/features/repository-changes/git/change-files.ts";
import {
  changedEntries,
  writeIndexEntries,
} from "#server/features/repository-changes/git/index-entries.ts";

export async function stageFiles(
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

export async function unstageFiles(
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

export async function keepIgnoredFiles(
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

export async function pathspecGit(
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

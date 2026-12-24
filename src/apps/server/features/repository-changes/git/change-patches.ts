import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  type GitCommandOptions,
  type GitCommandRunner,
  runRepositoryGit,
  worktreeTimeoutMilliseconds,
} from "#server/adapters/local-git/git-commands.ts";
import { changeIo } from "#server/features/repository-changes/git/change-failures.ts";
import { argumentGroups } from "#server/features/repository-changes/git/change-files.ts";

export async function withPatch<Value>(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  paths: readonly string[] | "all",
  use: (patchFile: string | null) => Promise<Value>,
  options: GitCommandOptions = {},
) {
  const scratch = await changeIo(() =>
    mkdtemp(join(tmpdir(), "rebase-patch-")),
  );
  const patch = join(scratch, "changes.patch");
  const part = join(scratch, "part.patch");
  try {
    let bytes = 0;
    for (const group of paths === "all" ? [[]] : argumentGroups(paths)) {
      await runRepositoryGit(
        git,
        directory,
        [
          "diff",
          "--binary",
          "--no-color",
          "--no-ext-diff",
          "--no-textconv",
          "--no-renames",
          "--submodule=short",
          "--ignore-submodules=dirty",
          "--src-prefix=a/",
          "--dst-prefix=b/",
          `--output=${part}`,
          ...args,
          "--",
          ...group,
        ],
        { ...options, timeoutMilliseconds: worktreeTimeoutMilliseconds },
      );
      bytes += await changeIo(async () => {
        await pipeline(
          createReadStream(part),
          createWriteStream(patch, { flags: "a", mode: 0o600 }),
        );
        return (await stat(part)).size;
      });
    }
    return await use(bytes === 0 ? null : patch);
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function applyPatchFile(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  patchFile: string,
  options: GitCommandOptions,
) {
  await runRepositoryGit(
    git,
    directory,
    ["apply", "--whitespace=nowarn", ...args, patchFile],
    { ...options, timeoutMilliseconds: worktreeTimeoutMilliseconds },
  );
}

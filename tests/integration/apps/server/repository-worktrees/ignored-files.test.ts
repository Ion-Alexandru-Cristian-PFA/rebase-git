import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createLocalGitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  copyIgnoredFiles,
  filesUnlike,
  withoutLinks,
} from "#server/features/repository-worktrees/ignored-files.ts";
import { createRepository } from "#tests-support/git.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

const directories: string[] = [];
const runner = createLocalGitCommandRunner();

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => removeTemporaryDirectory(path)),
  );
});

describe("ignored files of a worktree", () => {
  it("copies them next to ordinary files and into existing folders, never through a link, and notices changes even when the times were kept", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "rebase-ig-")));
    directories.push(root);
    const [from, to, outside] = ["from", "to", "outside"].map((name) =>
      join(root, name),
    ) as [string, string, string];
    await createRepository(from);
    await writeFile(
      join(from, ".git", "info", "exclude"),
      ".env\nlink\npackages/\n",
    );
    for (const folder of ["mixed", "kept", "linked"]) {
      await mkdir(join(from, folder));
      await writeFile(join(from, folder, ".env"), "KEY=1\n");
    }
    await writeFile(join(from, "mixed", "new.txt"), "untracked");
    await symlink(join(from, "mixed"), join(from, "link"), "junction");
    await mkdir(join(from, "packages"));
    await symlink(
      join(from, "mixed"),
      join(from, "packages", "one"),
      "junction",
    );
    await createRepository(to);
    await mkdir(join(to, "kept"));
    await mkdir(outside);
    await symlink(outside, join(to, "linked"), "junction");

    expect(await copyIgnoredFiles(runner, from, to)).toBe(1);

    expect(await readdir(join(to, "mixed"))).toEqual([".env"]);
    expect(await readFile(join(to, "kept", ".env"), "utf8")).toBe("KEY=1\n");
    expect(await readdir(outside)).toEqual([]);
    for (const link of ["link", "packages/one"])
      expect(await realpath(join(to, link))).toBe(join(to, "mixed"));
    const copies = ["mixed/.env", "kept/.env", "link", "packages/one"];
    expect(await filesUnlike(runner, from, to, copies)).toEqual([]);
    await rm(join(to, "link"));
    await symlink(outside, join(to, "link"), "junction");
    const { atime, mtime } = await stat(join(to, "kept", ".env"));
    await writeFile(join(to, "kept", ".env"), "KEY=2\n");
    await utimes(join(to, "kept", ".env"), atime, mtime);
    expect(await filesUnlike(runner, from, to, copies)).toEqual([
      "kept/.env",
      "link",
    ]);
  });

  it("removes links without touching what is behind them and puts them back when the removal fails", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "rebase-ig-")));
    directories.push(root);
    const [worktree, outside] = [join(root, "worktree"), join(root, "outside")];
    await createRepository(worktree);
    await writeFile(join(worktree, ".git", "info", "exclude"), "link\n");
    await mkdir(join(outside, "kept"), { recursive: true });
    await writeFile(join(outside, "kept", "notes.md"), "kept");
    await symlink(join(outside, "kept"), join(outside, "link"), "junction");
    const links = [join(worktree, "link"), join(worktree, "shortcut")];
    for (const link of links) await symlink(outside, link, "junction");
    const remove = (run: () => Promise<void>) =>
      withoutLinks(runner, worktree, { untracked: true }, run);

    await expect(
      remove(() => Promise.reject(new Error("refused"))),
    ).rejects.toThrow("refused");
    for (const link of links) expect(await realpath(link)).toBe(outside);

    await remove(() => Promise.resolve());
    expect(await readdir(worktree)).toEqual([".git"]);
    expect(await readdir(outside)).toEqual(["kept", "link"]);
    expect(await readdir(join(outside, "kept"))).toEqual(["notes.md"]);
  });
});

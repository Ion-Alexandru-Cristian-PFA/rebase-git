import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createLocalGitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  copyIgnoredFiles,
  filesUnlike,
} from "#server/features/repository-worktrees/ignored-files.ts";
import { createRepository } from "#tests-support/git.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => removeTemporaryDirectory(path)),
  );
});

describe("ignored files of a worktree", () => {
  it("copies them next to ordinary files and into existing folders, never through a link, and notices a changed link", async () => {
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
    await mkdir(join(to, "kept"), { recursive: true });
    await mkdir(outside);
    await symlink(outside, join(to, "linked"), "junction");

    expect(
      await copyIgnoredFiles(createLocalGitCommandRunner(), from, to),
    ).toBe(1);

    expect(await readdir(join(to, "mixed"))).toEqual([".env"]);
    expect(await readFile(join(to, "kept", ".env"), "utf8")).toBe("KEY=1\n");
    expect(await readdir(outside)).toEqual([]);
    for (const link of ["link", "packages/one"])
      expect(await realpath(join(to, link))).toBe(join(to, "mixed"));
    const copies = ["mixed/.env", "kept/.env", "link", "packages/one"];
    expect(await filesUnlike(from, to, copies)).toEqual([]);
    await rm(join(to, "link"));
    await symlink(outside, join(to, "link"), "junction");
    expect(await filesUnlike(from, to, copies)).toEqual(["link"]);
  });
});

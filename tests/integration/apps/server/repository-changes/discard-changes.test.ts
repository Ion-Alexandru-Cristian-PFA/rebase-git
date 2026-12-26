import { execFile } from "node:child_process";
import {
  access,
  chmod,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { createRepository, git } from "#tests-support/git.ts";
import { changesFixture } from "#tests-support/working-changes.ts";

const exec = promisify(execFile);

describe("discarding changes through Git", () => {
  it("keeps an untracked file that was replaced while the discard was prepared", async () => {
    let replaced = false;
    const f = await changesFixture(false, async (command) => {
      if (replaced || !command.arguments.includes("write-tree")) return;
      replaced = true;
      await writeFile(join(command.directory, "file.txt"), "replacement\n");
    });
    await expect(f.mutate("discard", "unstaged")).rejects.toMatchObject({
      reason: "Stale",
    });
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "replacement\n",
    );
  });

  it("discards untracked text, empty and binary files before the repository has an index", async () => {
    const f = await changesFixture(false);
    await writeFile(join(f.directory, "empty.txt"), "");
    await writeFile(join(f.directory, "binary.bin"), Buffer.from([0, 255, 1]));
    expect((await f.read()).unstaged).toHaveLength(3);
    await f.mutate("discard", "unstaged");
    expect((await f.read()).unstaged).toEqual([]);
  });

  it("discards untracked files and removes the folders they leave empty", async () => {
    const f = await changesFixture();
    await mkdir(join(f.directory, "new", "nested"), { recursive: true });
    await writeFile(join(f.directory, "new", "nested", "a.txt"), "a\n");
    await writeFile(join(f.directory, "new", "b.txt"), "b\n");
    await mkdir(join(f.directory, "kept"));
    await writeFile(join(f.directory, "kept", "c.txt"), "c\n");
    await f.mutate("discard", "unstaged", {
      _tag: "Files",
      paths: ["new/nested/a.txt", "new/b.txt"],
    });
    expect((await f.read()).unstaged.map((file) => file.path)).toEqual([
      "kept/c.txt",
    ]);
    await expect(readdir(f.directory)).resolves.not.toContain("new");
  });

  it("refuses to discard changes that live in a nested repository", async () => {
    const f = await changesFixture();
    await createRepository(join(f.directory, "nested"), {
      commits: ["nested"],
    });
    await writeFile(join(f.directory, "file.txt"), "edited\n");
    const paths = (await f.read()).unstaged.map((file) => file.path);

    await expect(
      f.mutate("discard", "unstaged", { _tag: "Files", paths: ["nested/"] }),
    ).rejects.toMatchObject({ reason: "Unsupported" });
    await f.mutate("discard", "unstaged");

    expect(paths).toEqual(["file.txt", "nested/"]);
    expect((await f.read()).unstaged.map((file) => file.path)).toEqual([
      "nested/",
    ]);
  });

  it("discards staged edits while retaining nonoverlapping unstaged edits", async () => {
    const f = await changesFixture();
    const before = Array.from({ length: 25 }, (_, i) => `line ${i}\n`).join("");
    await writeFile(join(f.directory, "file.txt"), before);
    await f.git("add", ".");
    await f.git("commit", "-m", "Long file");
    const staged = before.replace("line 1\n", "STAGED\n");
    await writeFile(join(f.directory, "file.txt"), staged);
    await f.git("add", ".");
    await writeFile(
      join(f.directory, "file.txt"),
      staged.replace("line 23\n", "UNSTAGED\n"),
    );
    await f.mutate("discard", "staged");
    expect((await f.read()).staged).toEqual([]);
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      before.replace("line 23\n", "UNSTAGED\n"),
    );
  });

  it("refuses to discard a staged edit of a file whose later edits Git hides", async () => {
    const f = await changesFixture();
    const file = join(f.directory, "file.txt");
    await writeFile(file, "staged\n");
    await f.git("add", "file.txt");
    await f.git("update-index", "--assume-unchanged", "file.txt");
    await writeFile(file, "only copy\n");
    await expect(f.mutate("discard", "staged")).rejects.toMatchObject({
      reason: "Conflict",
    });
    expect(await readFile(file, "utf8")).toBe("only copy\n");
  });

  it("undoes staged, unstaged and untracked discards", async () => {
    const f = await changesFixture();
    const file = join(f.directory, "file.txt");
    const created = join(f.directory, "new.bin");
    const lines = Array.from({ length: 25 }, (_, i) => `line ${i}\n`).join("");
    const staged = lines.replace("line 1\n", "STAGED\n");
    const edited = staged.replace("line 23\n", "UNSTAGED\n");
    await writeFile(file, lines);
    await f.git("commit", "-am", "Long file");
    await writeFile(file, staged);
    await f.git("add", "file.txt");
    await writeFile(file, edited);
    await writeFile(created, Buffer.from([0, 255, 1]));
    const before = await f.read();

    const first = await f.mutate("discard", "staged");
    await f.undo(first);
    const second = await f.mutate("discard", "unstaged");
    await expect(access(created)).rejects.toThrow();
    const undone = await f.undo(second);

    expect(undone.changes).toMatchObject({
      staged: before.staged,
      unstaged: before.unstaged,
    });
    expect(await readFile(file, "utf8")).toBe(edited);
    expect(await readFile(created)).toEqual(Buffer.from([0, 255, 1]));
  });

  it("undoes a discard byte for byte when Git converts line endings", async () => {
    const f = await changesFixture();
    await f.git("config", "core.autocrlf", "true");
    await f.git("config", "core.safecrlf", "true");
    const edited = "one\nTWO\nthree\n";
    const mixed = "lf\ncrlf\r\n";
    await writeFile(join(f.directory, "file.txt"), edited);
    await writeFile(join(f.directory, "mixed.txt"), mixed);

    await f.undo(await f.mutate("discard", "unstaged"));

    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(edited);
    expect(await readFile(join(f.directory, "mixed.txt"), "utf8")).toBe(mixed);
  });

  it("undoes a staged discard of text in another encoding byte for byte", async () => {
    const f = await changesFixture();
    const file = join(f.directory, "file.txt");
    const edited = Buffer.from("one\ncaf\u00e9\nthree\n", "latin1");
    await writeFile(file, edited);
    await f.git("add", "file.txt");
    const before = await f.read();

    const undone = await f.undo(await f.mutate("discard", "staged"));

    expect(undone.changes.staged).toEqual(before.staged);
    expect(undone.changes.unstaged).toEqual([]);
    expect(await readFile(file)).toEqual(edited);
  });

  it("says that a discard can't be undone once Git has cleaned it up", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "fresh.txt"), "fresh\n");
    const discarded = await f.mutate("discard", "unstaged");
    await f.git("gc", "--prune=now");

    await expect(f.undo(discarded)).rejects.toMatchObject({ reason: "Gone" });
  });

  it("discards a folder that was replaced by a file only together with that file", async () => {
    const f = await changesFixture();
    const folder = join(f.directory, "folder");
    await mkdir(folder);
    await writeFile(join(folder, "file.txt"), "tracked\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "Folder");
    await rm(folder, { recursive: true });
    await writeFile(folder, "file now\n");

    await expect(
      f.mutate("discard", "unstaged", {
        _tag: "Files",
        paths: ["folder/file.txt"],
      }),
    ).rejects.toMatchObject({ reason: "Conflict" });
    expect(await readFile(folder, "utf8")).toBe("file now\n");

    const discarded = await f.mutate("discard", "unstaged");
    expect(await readFile(join(folder, "file.txt"), "utf8")).toBe("tracked\n");
    await f.undo(discarded);
    expect(await readFile(folder, "utf8")).toBe("file now\n");
  });

  it.each([
    { name: "deleted file", section: "unstaged", rename: false, mixed: false },
    {
      name: "mixed selection",
      section: "unstaged",
      rename: false,
      mixed: true,
    },
    { name: "staged deletion", section: "staged", rename: false, mixed: false },
    { name: "renamed file", section: "staged", rename: true, mixed: false },
  ] as const)(
    "refuses to discard a $name over the folder that replaced it",
    async ({ section, rename, mixed }) => {
      const f = await changesFixture();
      const file = join(f.directory, "file.txt");
      await writeFile(join(f.directory, "other.txt"), "other\n");
      await f.git("add", ".");
      await f.git("commit", "-m", "Other");
      if (rename) await f.git("mv", "file.txt", "moved.txt");
      else await rm(file);
      await mkdir(file);
      await writeFile(join(file, "inside.txt"), "only copy\n");
      if (section === "staged") await f.git("add", "--all");
      else await writeFile(join(f.directory, "other.txt"), "edited\n");
      const status = (await f.git("status", "--porcelain")).stdout;

      await expect(
        f.mutate("discard", section, {
          _tag: "Files",
          paths: [
            rename ? "moved.txt" : "file.txt",
            ...(mixed ? ["other.txt"] : []),
          ],
        }),
      ).rejects.toMatchObject({
        reason: "Conflict",
        detail: expect.stringContaining("file.txt/inside.txt"),
      });

      expect(await readFile(join(file, "inside.txt"), "utf8")).toBe(
        "only copy\n",
      );
      expect((await f.git("status", "--porcelain")).stdout).toBe(status);
    },
  );

  it("puts every edit back when Git fails halfway through a discard", async () => {
    const f = await changesFixture();
    await writeFile(
      join(f.directory, ".gitattributes"),
      "*.big filter=offline\n",
    );
    await mkdir(join(f.directory, "model"));
    await writeFile(join(f.directory, "model", "weights.big"), "weights\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "Filtered file");
    await f.git("config", "filter.offline.clean", "cat");
    await f.git("config", "filter.offline.smudge", "git no-such-command");
    await f.git("config", "filter.offline.required", "true");
    const edited = {
      "file.txt": "edited\n",
      model: "file now\n",
      "new/created.txt": "created\n",
    };
    await mkdir(join(f.directory, "new"));
    await rm(join(f.directory, "model"), { recursive: true });
    for (const [path, content] of Object.entries(edited))
      await writeFile(join(f.directory, path), content);
    const before = await f.read();

    await expect(f.mutate("discard", "unstaged")).rejects.toMatchObject({
      detail: expect.stringContaining("weights.big"),
    });

    for (const [path, content] of Object.entries(edited))
      expect(await readFile(join(f.directory, path), "utf8")).toBe(content);
    const after = await f.read();
    expect(after.unstaged).toEqual(before.unstaged);
    expect(after.staged).toEqual([]);
  });

  it("keeps an edit made while a discard is prepared", async () => {
    let snapshots = 0;
    const f = await changesFixture(true, async (command) => {
      if (command.arguments[0] === "write-tree" && ++snapshots === 2)
        await writeFile(join(f.directory, "file.txt"), "newer\n");
    });
    await writeFile(join(f.directory, "file.txt"), "edited\n");

    await expect(f.mutate("discard", "unstaged")).rejects.toMatchObject({
      reason: "Stale",
    });

    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "newer\n",
    );
  });

  it("puts every edit back when the new index cannot be published", async () => {
    let trees = 0;
    const f = await changesFixture(true, async (command) => {
      if (command.arguments[0] !== "write-tree") return;
      trees++;
      const index = join(f.directory, ".git", "index");
      if (trees === 4) {
        await rename(index, `${index}.saved`);
        await mkdir(join(index, "blocked"), { recursive: true });
      }
      if (trees === 5) {
        await rm(index, { recursive: true });
        await rename(`${index}.saved`, index);
      }
    });
    const edited = { "file.txt": "edited\n", "created.txt": "created\n" };
    for (const [path, content] of Object.entries(edited))
      await writeFile(join(f.directory, path), content);

    await expect(f.mutate("discard", "unstaged")).rejects.toMatchObject({
      _tag: "RepositoryRejected",
    });

    for (const [path, content] of Object.entries(edited))
      expect(await readFile(join(f.directory, path), "utf8")).toBe(content);
  });

  it("undoes the discard of a file that became nested folders", async () => {
    const f = await changesFixture();
    const nested = join(f.directory, "file.txt", "folder");
    await rm(join(f.directory, "file.txt"));
    await mkdir(nested, { recursive: true });
    await writeFile(join(nested, "inside.txt"), "only copy\n");

    await f.undo(await f.mutate("discard", "unstaged"));

    expect(await readFile(join(nested, "inside.txt"), "utf8")).toBe(
      "only copy\n",
    );
  });

  it.each([
    { name: "file became a folder", before: "swap", after: "swap/child.txt" },
    { name: "folder became a file", before: "swap/child.txt", after: "swap" },
  ])(
    "discards a staged change where a $name only as a whole",
    async ({ before, after }) => {
      const f = await changesFixture();
      const replace = async (path: string, content: string) => {
        await rm(join(f.directory, "swap"), { recursive: true, force: true });
        await mkdir(dirname(join(f.directory, path)), { recursive: true });
        await writeFile(join(f.directory, path), content);
        await f.git("add", "--all");
      };
      await replace(before, "one\ntwo\nthree\nfour\n");
      await f.git("commit", "-m", "Before");
      await replace(after, "unrelated\n");
      const changes = await f.read();

      for (const path of [before, after])
        await expect(
          f.mutate("discard", "staged", { _tag: "Files", paths: [path] }),
        ).rejects.toMatchObject({ reason: "Conflict" });
      expect((await f.read()).staged).toEqual(changes.staged);

      const discarded = await f.mutate("discard", "staged");
      expect(discarded.changes.staged).toEqual([]);
      expect(await readFile(join(f.directory, before), "utf8")).toBe(
        "one\ntwo\nthree\nfour\n",
      );
      expect((await f.undo(discarded)).changes.staged).toEqual(changes.staged);
    },
  );

  it.skipIf(process.platform === "win32")(
    "reports a file that cannot be deleted and puts the other edits back",
    async (context) => {
      const f = await changesFixture();
      const locked = join(f.directory, "locked");
      await mkdir(locked);
      await writeFile(join(locked, "kept.txt"), "kept\n");
      await writeFile(join(f.directory, "created.txt"), "created\n");
      await chmod(locked, 0o555);
      try {
        const writable = await writeFile(join(locked, "probe"), "").then(
          () => true,
          () => false,
        );
        if (writable) context.skip();
        await expect(f.mutate("discard", "unstaged")).rejects.toMatchObject({
          detail: expect.stringContaining("kept.txt"),
        });
        expect(await readFile(join(f.directory, "created.txt"), "utf8")).toBe(
          "created\n",
        );
      } finally {
        await chmod(locked, 0o755);
      }
    },
  );

  it("undoes a staged submodule update together with the files discarded with it", async () => {
    const f = await changesFixture();
    await f.git("config", "diff.ignoreSubmodules", "all");
    const { stdout } = await f.git("rev-parse", "HEAD");
    const first = stdout.trim();
    await f.git("commit", "--allow-empty", "-m", "Second");
    const second = (await f.git("rev-parse", "HEAD")).stdout.trim();
    await exec("git", [
      "clone",
      "--quiet",
      f.directory,
      join(f.directory, "module"),
    ]);
    const stageModule = (oid: string) =>
      f.git("update-index", "--add", "--cacheinfo", `160000,${oid},module`);
    await stageModule(first);
    await f.git("commit", "-m", "Module");
    await stageModule(second);
    await writeFile(join(f.directory, "file.txt"), "edited\n");
    await f.git("add", "file.txt");
    const before = await f.read();
    expect(before.staged.map(({ path }) => path)).toEqual([
      "file.txt",
      "module",
    ]);

    const discarded = await f.mutate("discard", "staged");
    expect(discarded.changes.staged).toEqual([]);
    const undone = await f.undo(discarded);

    expect(undone.changes.staged).toEqual(before.staged);
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "edited\n",
    );
  });

  it.skipIf(process.platform === "win32")(
    "undoes the discard of a script and of a folder that was replaced by a link",
    async () => {
      const f = await changesFixture();
      const folder = join(f.directory, "folder");
      const target = join(f.directory, "target");
      for (const path of [folder, target]) {
        await mkdir(path);
        await writeFile(join(path, "file.txt"), `${path}\n`);
      }
      await f.git("add", ".");
      await f.git("commit", "-m", "Folders");
      await rm(folder, { recursive: true });
      await symlink("target", folder);
      const script = join(f.directory, "run.sh");
      await writeFile(script, "run\n");
      await chmod(script, 0o755);
      await f.git("add", "--all");
      const before = await f.read();

      const undone = await f.undo(await f.mutate("discard", "staged"));

      expect(undone.changes.staged).toEqual(before.staged);
      expect(await readlink(folder)).toBe("target");
      expect((await stat(script)).mode & 0o111).not.toBe(0);
    },
  );

  it("refuses to undo over an empty folder before restoring other files", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "created.txt"), "created\n");
    await writeFile(join(f.directory, "file.txt"), "edited\n");
    const discarded = await f.mutate("discard", "unstaged");
    await mkdir(join(f.directory, "created.txt"));

    await expect(f.undo(discarded)).rejects.toMatchObject({
      reason: "Conflict",
    });

    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "one\ntwo\nthree\n",
    );
  });

  it("keeps an edit made while an undo is prepared", async () => {
    const f = await changesFixture(true, async (command) => {
      if (
        ["--cached", "--no-abbrev"].every((a) => command.arguments.includes(a))
      )
        await writeFile(join(f.directory, "file.txt"), "newer\n");
    });
    await writeFile(join(f.directory, "file.txt"), "edited\n");
    const discarded = await f.mutate("discard", "unstaged");

    await expect(f.undo(discarded)).rejects.toMatchObject({
      reason: "Conflict",
    });

    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "newer\n",
    );
  });

  it("keeps edits inside a submodule that is discarded with other files", async () => {
    const f = await changesFixture();
    const module = join(f.directory, "module");
    await createRepository(module, { commits: [] });
    await writeFile(join(module, "tracked.txt"), "tracked\n");
    await git(module, "add", ".");
    await git(module, "commit", "-m", "Tracked");
    await writeFile(
      join(f.directory, ".gitmodules"),
      '[submodule "module"]\n\tpath = module\n\turl = ./module\n',
    );
    await f.git("add", ".gitmodules", "module");
    await f.git("commit", "-m", "Module");
    await f.git("submodule", "init");
    await f.git("submodule", "absorbgitdirs");
    await f.git("config", "submodule.recurse", "true");
    await writeFile(join(module, "tracked.txt"), "only copy\n");
    await writeFile(join(f.directory, "file.txt"), "edited\n");

    await f.mutate("discard", "unstaged");

    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "one\ntwo\nthree\n",
    );
    expect(await readFile(join(module, "tracked.txt"), "utf8")).toBe(
      "only copy\n",
    );
  });

  it("undoes the discard of a file above 256 MiB", async () => {
    const f = await changesFixture();
    const file = join(f.directory, "large.bin");
    const bytes = 257 * 1_048_576;
    await writeFile(file, "start");
    await truncate(file, bytes);

    await f.undo(await f.mutate("discard", "unstaged"));

    expect((await stat(file)).size).toBe(bytes);
    expect((await readdir(f.directory)).sort()).toEqual([
      ".git",
      "file.txt",
      "large.bin",
    ]);
  });

  it("discards and restores a file marked with git add --intent-to-add", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "new.txt"), "new\n");
    await f.git("add", "--intent-to-add", "new.txt");
    const before = await f.read();

    const discarded = await f.mutate("discard", "unstaged");
    const undone = await f.undo(discarded);

    expect(discarded.changes.unstaged).toEqual([]);
    expect(undone.changes.unstaged).toEqual(before.unstaged);
  });

  it("refuses to undo a discard over later edits", async () => {
    const f = await changesFixture();
    const file = join(f.directory, "file.txt");
    await writeFile(file, "one\nDISCARDED\nthree\n");
    const discard = await f.mutate("discard", "unstaged");
    await writeFile(file, "one\nLATER\nthree\n");

    await expect(f.undo(discard)).rejects.toMatchObject({
      reason: "Conflict",
    });
    expect(await readFile(file, "utf8")).toBe("one\nLATER\nthree\n");
  });

  it("undoes a discard only on the branch or detached commit it was made on", async () => {
    const f = await changesFixture();
    const created = join(f.directory, "new.txt");
    await f.git("branch", "other");
    await writeFile(created, "discarded\n");
    await f.git("add", "new.txt");
    const discard = await f.mutate("discard", "staged");

    for (const elsewhere of [["other"], ["--detach"]]) {
      await f.git("switch", ...elsewhere);
      await expect(f.undo(discard)).rejects.toMatchObject({ reason: "Stale" });
      await expect(access(created)).rejects.toThrow();
      expect((await f.read()).staged).toEqual([]);
      await f.git("switch", "main");
    }
    await f.git("commit", "--allow-empty", "-m", "Later on the same branch");
    await f.undo(discard);

    expect(await readFile(created, "utf8")).toBe("discarded\n");
  });

  it("rejects overlapping staged discard without changing either version", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), "staged\n");
    await f.git("add", ".");
    await writeFile(join(f.directory, "file.txt"), "working\n");
    await expect(f.mutate("discard", "staged")).rejects.toMatchObject({
      reason: "Conflict",
    });
    expect((await f.git("show", ":file.txt")).stdout).toBe("staged\n");
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "working\n",
    );
    await f.mutate("stage", "unstaged");
  });

  it.each(["unstaged", "staged"] as const)(
    "discards %s nested edits when Git omits diff prefixes",
    async (section) => {
      const f = await changesFixture();
      await f.git("config", "diff.noprefix", "true");
      const path = join(f.directory, "src", "file.txt");
      const base = Array.from({ length: 12 }, (_, i) => `line ${i}\n`).join("");
      const unstaged = base.replace("line 11\n", "UNSTAGED\n");
      await mkdir(join(f.directory, "src"));
      await writeFile(path, base);
      await f.git("add", ".");
      await f.git("commit", "-m", "Nested");
      await writeFile(path, base.replace("line 0\n", "STAGED\n"));
      if (section === "staged") {
        await f.git("add", ".");
        await writeFile(path, unstaged.replace("line 0\n", "STAGED\n"));
      }
      await f.mutate("discard", section, {
        _tag: "Files",
        paths: ["src/file.txt"],
      });
      expect(await readFile(path, "utf8")).toBe(
        section === "staged" ? unstaged : base,
      );
      expect((await f.read())[section]).toEqual([]);
    },
  );

  it("discards a same-size edit that only the index timestamp marks as changed", async () => {
    const f = await changesFixture();
    const path = join(f.directory, "file.txt");
    const past = new Date("2020-01-01T00:00:00Z");
    await f.git("config", "core.checkStat", "minimal");
    await utimes(path, past, past);
    await f.git("update-index", "--refresh");
    await writeFile(path, "ONE\ntwo\nthree\n");
    await utimes(path, past, past);
    await utimes(join(f.directory, ".git", "index"), past, past);

    await f.mutate("discard", "unstaged");

    expect(await readFile(path, "utf8")).toBe("one\ntwo\nthree\n");
  });
});

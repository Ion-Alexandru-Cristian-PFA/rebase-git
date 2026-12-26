import { execFile } from "node:child_process";
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import {
  type ChangeSelection,
  ignoreTracked,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { createRepository, fastImport } from "#tests-support/git.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";
import { changesFixture } from "#tests-support/working-changes.ts";
import { hunkLines } from "#web/features/file-diff/diff-lines.ts";
import { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";

const exec = promisify(execFile);

describe("working changes through Git", () => {
  it.skipIf(process.platform === "win32")(
    "lists an unreadable untracked file without a line count",
    async (context) => {
      const f = await changesFixture();
      const locked = join(f.directory, "locked.txt");
      await writeFile(locked, "secret\n");
      await chmod(locked, 0o000);
      try {
        const readable = await readFile(locked).then(
          () => true,
          () => false,
        );
        if (readable) context.skip();
        expect((await f.read()).unstaged).toEqual([
          {
            path: "locked.txt",
            previousPath: null,
            status: "?",
            lines: null,
            lfs: false,
          },
        ]);
      } finally {
        await chmod(locked, 0o644);
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "counts the lines of a file whose name contains a tab",
    async () => {
      const f = await changesFixture();
      await writeFile(join(f.directory, "tab\tname.txt"), "one\n");
      await f.git("add", ".");
      await f.git("commit", "-m", "Tab name");
      await writeFile(join(f.directory, "tab\tname.txt"), "one\ntwo\n");
      await f.git("add", ".");
      expect((await f.read()).staged).toEqual([
        {
          path: "tab\tname.txt",
          previousPath: null,
          status: "M",
          lines: { added: 1, removed: 0 },
          lfs: false,
        },
      ]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "says that only the mode changed, unless Git ignores modes",
    async () => {
      const f = await changesFixture();
      await chmod(join(f.directory, "file.txt"), 0o755);
      expect((await f.diff()).mode).toEqual({ before: "644", after: "755" });
      await writeFile(join(f.directory, "file.txt"), "edited\n");
      await f.git("config", "core.fileMode", "false");
      expect((await f.diff()).mode).toBeUndefined();
    },
  );

  it("counts the lines each changed file adds and removes", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), "one\nTWO\nthree\nfour\n");
    await writeFile(join(f.directory, "staged.txt"), "a\nb\nc\n");
    await f.git("add", "staged.txt");
    await writeFile(join(f.directory, "new.txt"), "x\ny");
    await writeFile(join(f.directory, "image.bin"), Buffer.from([0, 255, 0]));
    const changes = await f.read();
    expect(changes.staged).toEqual([
      {
        path: "staged.txt",
        previousPath: null,
        status: "A",
        lines: { added: 3, removed: 0 },
        lfs: false,
      },
    ]);
    expect(
      Object.fromEntries(
        changes.unstaged.map((file) => [file.path, file.lines]),
      ),
    ).toEqual({
      "file.txt": { added: 2, removed: 1 },
      "new.txt": { added: 2, removed: 0 },
      "image.bin": null,
    });
  });

  it("rejects external edits while preparing stage", async () => {
    let changed = false;
    const f = await changesFixture(true, async (command) => {
      if (!changed && command.arguments.includes("update-index")) {
        changed = true;
        await writeFile(join(command.directory, "file.txt"), "external edit\n");
      }
    });
    await writeFile(join(f.directory, "file.txt"), "reviewed edit\n");
    await expect(f.mutate("stage", "unstaged")).rejects.toMatchObject({
      reason: "Stale",
    });
    expect(changed).toBe(true);
    expect((await f.git("show", ":file.txt")).stdout).toBe("one\ntwo\nthree\n");
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "external edit\n",
    );
  });

  it("keeps the real index locked until the reviewed commit is published", async () => {
    let competingStageRejected = false;
    const f = await changesFixture(true, async (command) => {
      if (!command.arguments.includes("commit")) return;
      await expect(
        exec("git", ["-C", command.directory, "add", "."]),
      ).rejects.toMatchObject({ code: 128 });
      competingStageRejected = true;
    });
    await writeFile(join(f.directory, "file.txt"), "reviewed\n");
    await f.git("add", ".");
    await writeFile(join(f.directory, "file.txt"), "unstaged\n");
    const snapshot = await f.read();
    await f.service.commit({
      ...f.scope,
      revision: snapshot.revision,
      message: "Reviewed",
    });
    expect(competingStageRejected).toBe(true);
    expect((await f.git("show", "HEAD:file.txt")).stdout).toBe("reviewed\n");
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "unstaged\n",
    );
  });

  it("applies selected lines to filenames with spaces, quotes and Unicode", async () => {
    const f = await changesFixture();
    const path =
      process.platform === "win32" ? "a λ file.txt" : 'a "quoted" λ file.txt';
    await writeFile(join(f.directory, path), "before\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "Unusual filename");
    await writeFile(join(f.directory, path), "after\n");
    const diff = await f.diff("unstaged", false, path);
    await f.mutate("stage", "unstaged", {
      _tag: "Lines",
      path,
      revision: diff.revision,
      lines: ["-1", "+1"],
    });
    expect((await f.git("show", `:${path}`)).stdout).toBe("after\n");
    expect((await f.read()).unstaged).toEqual([]);
  });

  it("stages Windows worktree lines using the repository's LF normalization", async () => {
    const f = await changesFixture();
    await f.git("config", "core.autocrlf", "true");
    await writeFile(join(f.directory, "file.txt"), "ONE\r\ntwo\r\nthree\r\n");
    const diff = await f.diff();
    expect(diff.after).toBe("ONE\ntwo\nthree\n");
    await f.mutate("stage", "unstaged", {
      _tag: "Lines",
      path: "file.txt",
      revision: diff.revision,
      lines: ["-1", "+1"],
    });
    expect((await f.git("show", ":file.txt")).stdout).toBe("ONE\ntwo\nthree\n");
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "ONE\r\ntwo\r\nthree\r\n",
    );
    await f.mutate("unstage", "staged");
    const discard = await f.diff();
    await f.mutate("discard", "unstaged", {
      _tag: "Lines",
      path: "file.txt",
      revision: discard.revision,
      lines: ["-1", "+1"],
    });
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "one\r\ntwo\r\nthree\r\n",
    );
  });

  it("stages the last hunk shown by Git without its final newline and leaves the first hunk unstaged", async () => {
    const f = await changesFixture();
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`);
    await writeFile(join(f.directory, "file.txt"), `${lines.join("\n")}\n`);
    await f.git("add", ".");
    await f.git("commit", "-m", "Ten lines");
    const edited = lines.map((line, i) =>
      i === 1 || i === 9 ? line.toUpperCase() : line,
    );
    await writeFile(join(f.directory, "file.txt"), edited.join("\n"));
    const diff = await f.diff();
    const hunks = createChangeDiffModel(diff).metadata?.hunks ?? [];
    expect(hunks).toHaveLength(2);
    const last = hunks[1];
    await f.mutate("stage", "unstaged", {
      _tag: "Lines",
      path: "file.txt",
      revision: diff.revision,
      lines: last ? hunkLines(last) : [],
    });
    expect((await f.git("show", ":file.txt")).stdout).toBe(
      [...lines.slice(0, 9), "LINE 10"].join("\n"),
    );
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      edited.join("\n"),
    );
  });

  it("stages and unstages selected lines without changing the worktree", async () => {
    const f = await changesFixture();
    const content = "ONE\nTWO\nthree\n";
    await writeFile(join(f.directory, "file.txt"), content);
    const diff = await f.diff();
    await f.mutate("stage", "unstaged", {
      _tag: "Lines",
      path: "file.txt",
      revision: diff.revision,
      lines: ["-1", "+1"],
    });
    expect((await f.git("show", ":file.txt")).stdout).toBe("two\nONE\nthree\n");
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(content);
    const staged = await f.diff("staged");
    await f.mutate("unstage", "staged", {
      _tag: "Lines",
      path: "file.txt",
      revision: staged.revision,
      lines: ["-1", "+2"],
    });
    expect((await f.read()).staged).toEqual([]);
  });

  it("keeps a new script executable when only some of its lines are staged", async () => {
    const f = await changesFixture();
    const script = join(f.directory, "run.sh");
    await writeFile(script, "one\ntwo\n");
    await chmod(script, 0o755);
    const diff = await f.diff("unstaged", false, "run.sh");

    await f.mutate("stage", "unstaged", {
      _tag: "Lines",
      path: "run.sh",
      revision: diff.revision,
      lines: ["+1"],
    });

    expect((await f.git("ls-files", "--stage", "run.sh")).stdout).toMatch(
      process.platform === "win32" ? /^100644 / : /^100755 /,
    );
    expect((await f.git("show", ":run.sh")).stdout).toBe("one\n");
  });

  it.skipIf(process.platform !== "linux")(
    "stages nothing and names the file when a file name is not UTF-8",
    async () => {
      const f = await changesFixture();
      await writeFile(
        Buffer.concat([Buffer.from(`${f.directory}/caf`), Buffer.from([0xe9])]),
        "coffee\n",
      );
      await writeFile(join(f.directory, "caf\ufffd"), "other\n");
      await writeFile(join(f.directory, "file.txt"), "edited\n");

      await expect(f.mutate("stage", "unstaged")).rejects.toMatchObject({
        reason: "Unsupported",
        detail: expect.stringContaining("caf\ufffd is not UTF-8"),
      });

      expect((await f.read()).staged).toEqual([]);
    },
  );

  it("stages everything but the unresolved conflicts", async () => {
    const f = await changesFixture();
    const file = join(f.directory, "file.txt");
    await f.git("checkout", "-b", "topic");
    await writeFile(file, "topic\n");
    await f.git("commit", "-am", "Topic");
    await f.git("checkout", "-b", "current", "HEAD~1");
    await writeFile(file, "current\n");
    await f.git("commit", "-am", "Current");
    await expect(f.git("merge", "topic")).rejects.toThrow();
    await writeFile(join(f.directory, "new.txt"), "new\n");

    const { changes } = await f.mutate("stage", "unstaged");

    expect(changes.staged).toContainEqual(
      expect.objectContaining({ path: "new.txt", status: "A" }),
    );
    expect(changes.unstaged).toMatchObject([{ path: "file.txt", status: "U" }]);
  });

  it("stages and unstages files that became folders, folders that became files and nested repositories", async () => {
    const f = await changesFixture();
    const at = (...path: string[]) => join(f.directory, ...path);
    await mkdir(at("folder"));
    await writeFile(at("folder", "one.txt"), "one\n");
    await writeFile(at("folder", "two.txt"), "two\n");
    await writeFile(at("became-folder"), "file\n");
    await writeFile(at("deleted.txt"), "deleted\n");
    await writeFile(at("became-repository"), "file\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "Before");
    await rm(at("folder"), { recursive: true });
    await writeFile(at("folder"), "a file now\n");
    await rm(at("became-folder"));
    await mkdir(at("became-folder"));
    await writeFile(at("became-folder", "inside.txt"), "inside\n");
    await rm(at("deleted.txt"));
    await rm(at("became-repository"));
    for (const name of ["nested", "became-repository"])
      await createRepository(at(name), { commits: [name] });
    const entries = async () => (await f.git("ls-files", "--stage")).stdout;
    const committed = await entries();
    await f.git("add", "--all");
    const expected = await entries();
    await f.git("reset");

    await f.mutate("stage", "unstaged");
    const staged = await entries();
    await f.mutate("unstage", "staged");

    expect(staged).toBe(expected);
    expect(await entries()).toBe(committed);
  });

  it("refuses to stage a new file outside the sparse checkout", async () => {
    const f = await changesFixture();
    for (const folder of ["inside", "outside"]) {
      await mkdir(join(f.directory, folder));
      await writeFile(join(f.directory, folder, "file.txt"), "text\n");
    }
    await f.git("add", ".");
    await f.git("commit", "-m", "Folders");
    await f.git("sparse-checkout", "set", "inside");
    await mkdir(join(f.directory, "outside"), { recursive: true });
    await writeFile(join(f.directory, "outside", "new.txt"), "new\n");

    await expect(f.mutate("stage", "unstaged")).rejects.toMatchObject({
      reason: "GitFailed",
    });
    expect((await f.read()).staged).toEqual([]);
  });

  it("stages and discards more than a thousand chosen files", async () => {
    const f = await changesFixture();
    const paths = Array.from({ length: 1_100 }, (_, index) => `${index}.txt`);
    for (const path of paths) await writeFile(join(f.directory, path), "one\n");
    const selection = { _tag: "Files", paths } as const;

    const { changes } = await f.mutate("stage", "unstaged", selection);
    await f.mutate("discard", "staged", selection);

    expect(changes.staged).toHaveLength(1_100);
    expect(await f.read()).toMatchObject({ staged: [], unstaged: [] });
  });

  it("handles an initial commit and partially staged untracked files", async () => {
    const f = await changesFixture(false);
    const diff = await f.diff();
    await f.mutate("stage", "unstaged", {
      _tag: "Lines",
      path: "file.txt",
      revision: diff.revision,
      lines: ["+1"],
    });
    expect((await f.git("show", ":file.txt")).stdout).toBe("one\n");
    const state = await f.read();
    await f.service.commit({
      ...f.scope,
      revision: state.revision,
      message: "First",
    });
    expect((await f.git("show", "HEAD:file.txt")).stdout).toBe("one\n");
    expect((await f.read()).unstaged).toHaveLength(1);
  });

  it.each(["discard", "stage"] as const)(
    "shows a file whose line endings Git protects but refuses to %s only some of its lines",
    async (action) => {
      const f = await changesFixture();
      await f.git("config", "core.autocrlf", "true");
      await f.git("config", "core.safecrlf", "true");
      const edited = "ONE\ntwo\nTHREE\n";
      await writeFile(join(f.directory, "file.txt"), edited);
      const { revision, after } = await f.diff("unstaged");
      expect(after).toBe(edited);

      await expect(
        f.mutate(action, "unstaged", {
          _tag: "Lines",
          path: "file.txt",
          revision,
          lines: ["-1", "+1"],
        }),
      ).rejects.toMatchObject({
        detail: expect.stringContaining("LF would be replaced by CRLF"),
      });

      expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
        edited,
      );
      expect((await f.read()).staged).toEqual([]);
    },
  );

  it("keeps an ignored new file in Changes after it is unstaged", async () => {
    const f = await changesFixture();
    const ignored = "build output.log";
    await writeFile(join(f.directory, ".gitignore"), "*.log\n");
    await writeFile(join(f.directory, ignored), "log\n");
    await writeFile(join(f.directory, "new.txt"), "new\n");
    await f.git("add", "--force", ".");

    const unstaged = await f.mutate("unstage", "staged");
    expect(
      unstaged.changes.unstaged.map(({ path, status }) => [status, path]),
    ).toEqual([
      ["A", ignored],
      ["?", ".gitignore"],
      ["?", "new.txt"],
    ]);
    const only: ChangeSelection = { _tag: "Files", paths: [ignored] };
    const staged = await f.mutate("stage", "unstaged", only);
    expect(staged.changes.staged.map(({ path }) => path)).toEqual([ignored]);
    await f.mutate("unstage", "staged");
    const discarded = await f.mutate("discard", "unstaged", only);

    expect(discarded.changes.unstaged.map(({ path }) => path)).toEqual([
      ".gitignore",
      "new.txt",
    ]);
    await expect(access(join(f.directory, ignored))).rejects.toThrow();
  });

  it("prefills the amend message without the signature check Git is set to print", async () => {
    const f = await changesFixture();
    const commit = (await f.git("cat-file", "commit", "HEAD")).stdout;
    const signed = join(f.directory, ".git", "signed-commit");
    await writeFile(
      signed,
      commit.replace(
        /^committer .*$/m,
        "$&\ngpgsig -----BEGIN SSH SIGNATURE-----\n AAAA\n -----END SSH SIGNATURE-----",
      ),
    );
    const { stdout } = await f.git("hash-object", "-t", "commit", "-w", signed);
    await f.git("update-ref", "HEAD", stdout.trim());
    await f.git("config", "log.showSignature", "true");

    expect((await f.read(true)).message).toBe("Initial");
  });

  it("commits every change, untracked files included, when nothing is staged", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), "edited\n");
    await writeFile(join(f.directory, "new.txt"), "new\n");
    const state = await f.read();
    await f.service.commit({
      ...f.scope,
      revision: state.revision,
      message: "Everything",
    });
    expect((await f.git("show", "HEAD:file.txt")).stdout).toBe("edited\n");
    expect((await f.git("show", "HEAD:new.txt")).stdout).toBe("new\n");
    const after = await f.read();
    expect([...after.unstaged, ...after.staged]).toEqual([]);
  });

  it("refuses to commit nothing, without a message or over the conflicts a stash left", async () => {
    const f = await changesFixture();
    const file = join(f.directory, "file.txt");
    const commit = async (message: string) =>
      f.service.commit({
        ...f.scope,
        revision: (await f.read()).revision,
        message,
      });

    await expect(commit("Nothing")).rejects.toMatchObject({
      detail: "There is nothing to commit.",
    });
    await writeFile(file, "stashed\n");
    await expect(commit(" \n")).rejects.toMatchObject({
      detail: "Write a commit message first.",
    });
    await f.git("stash", "push");
    await writeFile(file, "committed\n");
    await commit("Committed");
    await expect(f.git("stash", "apply")).rejects.toThrow();
    await expect(commit("Conflicted")).rejects.toMatchObject({
      reason: "Conflict",
    });

    expect((await f.git("log", "-1", "--format=%s")).stdout.trim()).toBe(
      "Committed",
    );
  });

  it("refuses to commit everything when a file changes while it is staged", async () => {
    let changed = false;
    const f = await changesFixture(true, async (command) => {
      if (!changed && command.arguments.includes("update-index")) {
        changed = true;
        await writeFile(join(command.directory, "file.txt"), "external edit\n");
      }
    });
    await writeFile(join(f.directory, "file.txt"), "reviewed edit\n");
    const state = await f.read();
    await expect(
      f.service.commit({
        ...f.scope,
        revision: state.revision,
        message: "Everything",
      }),
    ).rejects.toMatchObject({ reason: "Stale" });
    expect(changed).toBe(true);
    expect((await f.git("log", "-1", "--format=%s")).stdout.trim()).toBe(
      "Initial",
    );
    expect((await f.git("show", ":file.txt")).stdout).toBe("one\ntwo\nthree\n");
  });

  it("allows message-only amend and retains files left unstaged", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), "working\n");
    const snapshot = await f.read(true);
    await f.service.commit({
      ...f.scope,
      amend: true,
      revision: snapshot.revision,
      message: "Reworded",
    });
    expect((await f.git("log", "-1", "--format=%s")).stdout.trim()).toBe(
      "Reworded",
    );
    expect((await f.read()).unstaged).toHaveLength(1);
  });

  it("rejects stale mutations and paths from a different worktree", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), "old selection\n");
    const state = await f.read();
    await writeFile(join(f.directory, "file.txt"), "new external edit\n");
    await expect(
      f.service.mutate({
        ...f.scope,
        revision: state.revision,
        action: "discard",
        section: "unstaged",
        selection: { _tag: "All" },
      }),
    ).rejects.toMatchObject({ reason: "Stale" });
    await expect(
      f.service.read({ ...f.scope, worktreePath: tmpdir() }),
    ).rejects.toMatchObject({ reason: "Missing" });
  });

  it("tracks index-only edits in the linked worktree's own index", async () => {
    const f = await changesFixture();
    const parent = `${f.directory}-linked`;
    const linked = join(parent, "linked");
    await f.git("worktree", "add", "-b", "linked", linked);
    const git = (...args: string[]) => exec("git", ["-C", linked, ...args]);
    await writeFile(join(linked, "file.txt"), "staged\n");
    await git("add", ".");
    await writeFile(join(linked, "file.txt"), "working\n");
    await writeFile(join(parent, "restaged.txt"), "restaged\n");
    const blob = (
      await git("hash-object", "-w", join(parent, "restaged.txt"))
    ).stdout.trim();
    const read = () => f.service.read({ ...f.scope, worktreePath: linked });
    const before = await read();
    await git("update-index", "--cacheinfo", `100644,${blob},file.txt`);
    const after = await read();
    expect(after.staged).toEqual(before.staged);
    expect(after.unstaged).toEqual(before.unstaged);
    expect(after.revision).not.toBe(before.revision);
  });

  it("views an unstaged diff without writing objects to the repository", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), "unwritten edit\n");
    const objects = async () => (await f.git("count-objects", "-v")).stdout;
    const before = await objects();
    expect((await f.diff()).after).toBe("unwritten edit\n");
    expect(await objects()).toBe(before);
  });

  it("handles binary and literal pathspec filenames at whole-file level", async () => {
    const f = await changesFixture();
    const path =
      process.platform === "win32" ? "[literal].bin" : ":(glob)*.bin";
    const bytes = Buffer.from([0, 255, 128, 1]);
    await writeFile(join(f.directory, path), bytes);
    expect((await f.diff("unstaged", false, path)).kind).toBe("binary");
    await f.mutate("stage", "unstaged", { _tag: "Files", paths: [path] });
    expect((await f.read()).staged.map((file) => file.path)).toEqual([path]);
    await f.mutate("discard", "staged");
    expect((await f.read()).staged).toEqual([]);
  });
});

const caseInsensitive = await caseInsensitiveFileSystem();

describe("renamed files through Git", () => {
  const original = Array.from({ length: 10 }, (_, i) => `line ${i}\n`).join("");
  const edited = original.replace("line 1\n", "LINE 1\n");
  async function renamed() {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), original);
    await f.git("commit", "-am", "Longer file");
    await f.git("mv", "file.txt", "moved.txt");
    await writeFile(join(f.directory, "moved.txt"), edited);
    await f.git("add", "moved.txt");
    return f;
  }
  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    );

  it("reads a staged rename with its source and content diff", async () => {
    const f = await renamed();
    expect((await f.read()).staged).toEqual([
      {
        path: "moved.txt",
        previousPath: "file.txt",
        status: "R",
        lines: { added: 1, removed: 1 },
        lfs: false,
      },
    ]);
    const diff = await f.diff("staged", false, "moved.txt", "file.txt");
    expect(diff.before).toBe(original);
    expect(diff.after).toBe(edited);
  });
  it("unstages both paths of a rename without touching the worktree", async () => {
    const f = await renamed();
    await f.mutate("unstage", "staged", {
      _tag: "Files",
      paths: ["moved.txt"],
    });
    const changes = await f.read();
    expect(changes.staged).toEqual([]);
    expect(
      changes.unstaged.map((file) => `${file.status} ${file.path}`).sort(),
    ).toEqual(["? moved.txt", "D file.txt"]);
    expect(await readFile(join(f.directory, "moved.txt"), "utf8")).toBe(edited);
  });
  it("discards a rename by restoring the original file", async () => {
    const f = await renamed();
    await f.mutate("discard", "staged");
    const changes = await f.read();
    expect([...changes.staged, ...changes.unstaged]).toEqual([]);
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      original,
    );
    expect(await exists(join(f.directory, "moved.txt"))).toBe(false);
  });
  it("keeps the rename staged when unstaging selected lines", async () => {
    const f = await renamed();
    const diff = await f.diff("staged", false, "moved.txt", "file.txt");
    await f.mutate("unstage", "staged", {
      _tag: "Lines",
      path: "moved.txt",
      revision: diff.revision,
      lines: ["-2", "+2"],
    });
    expect((await f.read()).staged).toEqual([
      {
        path: "moved.txt",
        previousPath: "file.txt",
        status: "R",
        lines: { added: 0, removed: 0 },
        lfs: false,
      },
    ]);
    expect((await f.git("show", ":moved.txt")).stdout).toBe(original);
    expect(await readFile(join(f.directory, "moved.txt"), "utf8")).toBe(edited);
  });
  it.each(["untracked", "ignored", "marked with git add --intent-to-add"])(
    "refuses to discard a rename over a file at the original path that is %s",
    async (kind) => {
      const f = await renamed();
      const original = join(f.directory, "file.txt");
      if (kind === "ignored")
        await writeFile(
          join(f.directory, ".git", "info", "exclude"),
          "file.txt\n",
        );
      await writeFile(original, "new file\n");
      if (kind.startsWith("marked"))
        await f.git("add", "--intent-to-add", "file.txt");
      await expect(f.mutate("discard", "staged")).rejects.toMatchObject({
        reason: "Conflict",
      });
      expect(await readFile(original, "utf8")).toBe("new file\n");
      expect(await readFile(join(f.directory, "moved.txt"), "utf8")).toBe(
        edited,
      );
    },
  );
  it.skipIf(caseInsensitive)(
    "refuses to discard a case-only rename over another file that Git hides",
    async () => {
      const f = await changesFixture();
      await f.git("mv", "file.txt", "File.txt");
      await f.git("config", "core.ignorecase", "true");
      await writeFile(join(f.directory, "file.txt"), "only copy\n");
      await expect(f.mutate("discard", "staged")).rejects.toMatchObject({
        reason: "Conflict",
      });
      expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
        "only copy\n",
      );
    },
  );
  it("shows added and deleted files when too many files changed to match renames", async () => {
    const f = await changesFixture();
    const count = 1001;
    const data = (content: string) => `data <<END\n${content}END\n`;
    const blob = (mark: number, content: string) =>
      `blob\nmark :${mark}\n${data(content)}`;
    const commit = (ref: string, parent: string, changes: string) =>
      `commit ${ref}\ncommitter Test <test@example.com> 0 +0000\n${data("Many files\n")}from ${parent}\n${changes}`;
    const files = (path: string, mark: number) =>
      Array.from(
        { length: count },
        (_, i) => `M 100644 :${mark} ${path}-${i}.txt\n`,
      ).join("");
    await fastImport(
      f.directory,
      blob(1, original) +
        blob(2, edited) +
        commit("refs/heads/main", "refs/heads/main^0", files("from/old", 1)) +
        commit(
          "refs/heads/renamed",
          "refs/heads/main",
          `D from\n${files("to/new", 2)}`,
        ),
    );
    await f.git("read-tree", "renamed");
    await f.git("config", "diff.renameLimit", String(count + 1));
    const changes = await f.read();
    expect(changes.renamesLimited).toBe(true);
    expect(changes.staged).toHaveLength(count * 2);
    expect(changes.staged.every((file) => file.previousPath === null)).toBe(
      true,
    );
  });
  it.skipIf(!caseInsensitive)(
    "discards a case-only rename without deleting the file",
    async () => {
      const f = await changesFixture();
      await f.git("mv", "file.txt", "File.txt");
      expect((await f.read()).staged).toEqual([
        {
          path: "File.txt",
          previousPath: "file.txt",
          status: "R",
          lines: { added: 0, removed: 0 },
          lfs: false,
        },
      ]);
      await f.mutate("discard", "staged");
      const changes = await f.read();
      expect([...changes.staged, ...changes.unstaged]).toEqual([]);
      expect(await readdir(f.directory)).toContain("file.txt");
      expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
        "one\ntwo\nthree\n",
      );
    },
  );
});

describe("ignoring paths through Git", () => {
  it("refuses a path that leaves the worktree through a linked folder", async () => {
    const f = await changesFixture();
    const outside = join(f.directory, "..", "outside");
    await mkdir(outside);
    await symlink(outside, join(f.directory, "linked"), "junction");
    await expect(
      f.ignore(["notes.txt", "linked/secret.txt"]),
    ).rejects.toMatchObject({
      detail: "The file is outside this worktree.",
    });
  });
  it("appends anchored rules to .gitignore without touching its other lines", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, ".gitignore"), "# build\r\ndist/");
    await mkdir(join(f.directory, "coverage", "nested"), { recursive: true });
    await writeFile(
      join(f.directory, "coverage", "nested", "lcov.info"),
      "TN:\n",
    );
    await writeFile(join(f.directory, "notes [draft].txt"), "notes\n");
    await writeFile(join(f.directory, "keep.txt"), "keep\n");

    const written = await f.ignore(["coverage/", "notes [draft].txt"]);

    expect(await readFile(join(f.directory, ".gitignore"), "utf8")).toBe(
      "# build\r\ndist/\r\n/coverage/\r\n/notes \\[draft].txt\r\n",
    );
    expect(written.changes.unstaged.map((file) => file.path)).toEqual([
      ".gitignore",
      "keep.txt",
    ]);
    await f.ignore(["coverage/"]);
    expect(await readFile(join(f.directory, ".gitignore"), "utf8")).toBe(
      "# build\r\ndist/\r\n/coverage/\r\n/notes \\[draft].txt\r\n",
    );
  });
  it("writes local rules to the shared exclude file of a linked worktree", async () => {
    const f = await changesFixture();
    const linked = join(f.directory, "..", "linked");
    await f.git("worktree", "add", "--detach", linked);
    await writeFile(join(linked, "local.log"), "log\n");

    const written = await f.service.ignore({
      ...f.scope,
      worktreePath: linked,
      target: "local",
      paths: ["local.log"],
      untrack: false,
    });

    expect(
      await readFile(join(f.directory, ".git", "info", "exclude"), "utf8"),
    ).toMatch(/\n\/local\.log\n$/);
    expect(written.changes.unstaged).toEqual([]);
    await expect(access(join(linked, ".gitignore"))).rejects.toThrow();
  });
  it("ignores every file of a type and untracks only the one asked for", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "other.txt"), "other\n");
    await f.git("add", "other.txt");
    await f.git("commit", "-m", "Other");
    await writeFile(join(f.directory, "new.txt"), "new\n");
    await writeFile(join(f.directory, "file.txt"), "local edit\n");
    const request = {
      ...f.scope,
      target: "repository" as const,
      paths: ["file.txt"],
      extension: ".txt",
    };

    await expect(
      f.service.ignore({ ...request, untrack: false }),
    ).rejects.toMatchObject(ignoreTracked("file.txt", 1));
    const written = await f.service.ignore({ ...request, untrack: true });

    expect(await readFile(join(f.directory, ".gitignore"), "utf8")).toBe(
      "*.txt\n",
    );
    expect(written.changes.staged.map(({ path }) => path)).toEqual([
      "file.txt",
    ]);
    expect(written.changes.unstaged.map(({ path }) => path)).toEqual([
      ".gitignore",
    ]);
  });
  it.each(["changed again", "deleted", "hidden from Git and deleted"])(
    "refuses to untrack a file with staged edits that was %s on disk",
    async (kind) => {
      const f = await changesFixture();
      const path = join(f.directory, "file.txt");
      await writeFile(path, "staged\n");
      await f.git("add", "file.txt");
      if (kind.startsWith("hidden"))
        await f.git("update-index", "--assume-unchanged", "file.txt");
      await (kind === "changed again" ? writeFile(path, "newer\n") : rm(path));

      await expect(
        f.ignore(["file.txt"], "repository", true),
      ).rejects.toMatchObject({ reason: "Conflict" });

      expect((await f.git("show", ":file.txt")).stdout).toBe("staged\n");
      await expect(access(join(f.directory, ".gitignore"))).rejects.toThrow();
    },
  );
  it("asks before untracking a tracked file and keeps it on disk", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, "file.txt"), "local edit\n");

    await expect(f.ignore(["file.txt"])).rejects.toMatchObject(
      ignoreTracked("file.txt", 1),
    );
    await expect(access(join(f.directory, ".gitignore"))).rejects.toThrow();

    const written = await f.ignore(["file.txt"], "repository", true);

    expect(written.changes.staged).toMatchObject([
      { path: "file.txt", status: "D" },
    ]);
    expect(written.changes.unstaged.map((file) => file.path)).toEqual([
      ".gitignore",
    ]);
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "local edit\n",
    );
  });
});

describe("explaining ignored paths through Git", () => {
  it("names the rule, its file and its line, wherever the rule lives", async () => {
    const f = await changesFixture();
    await mkdir(join(f.directory, "..", "personal"));
    await writeFile(
      join(f.directory, "..", "personal", ".gitignore"),
      "*.bak\n",
    );
    await f.git("config", "core.excludesFile", "./../personal/.gitignore");
    await writeFile(
      join(f.directory, ".gitignore"),
      "*.log\r\n!keep.log\r\n/coverage/\r\n",
    );
    await mkdir(join(f.directory, "packages", "web"), { recursive: true });
    await writeFile(join(f.directory, "packages", ".gitignore"), "*.tmp\n");
    await writeFile(
      join(f.directory, ".git", "info", "exclude"),
      "# local\n/notes.md\n",
    );
    const rule = (path: string) =>
      f.service.ignoreRule({ ...f.scope, path, includeTracked: false });

    expect(await rule("debug.log")).toEqual({
      pattern: "*.log",
      file: ".gitignore",
      line: 1,
      inWorktree: true,
    });
    expect(await rule("coverage/nested/index.html")).toMatchObject({
      pattern: "/coverage/",
      line: 3,
    });
    expect(await rule("packages/web/cache.tmp")).toMatchObject({
      pattern: "*.tmp",
      file: "packages/.gitignore",
    });
    expect(await rule("notes.md")).toEqual({
      pattern: "/notes.md",
      file: ".git/info/exclude",
      line: 2,
      inWorktree: false,
    });
    expect(await rule("old.bak")).toMatchObject({
      pattern: "*.bak",
      line: 1,
      inWorktree: false,
    });
    expect(await rule("keep.log")).toBeNull();
    expect(await rule("file.txt")).toBeNull();
  });
  it("explains a tracked file only when asked about tracked files", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, ".gitignore"), "file.txt\n");
    const rule = (includeTracked: boolean) =>
      f.service.ignoreRule({ ...f.scope, path: "file.txt", includeTracked });

    expect(await rule(false)).toBeNull();
    expect(await rule(true)).toEqual({
      pattern: "file.txt",
      file: ".gitignore",
      line: 1,
      inWorktree: true,
    });
  });
  it("untracks a file a rule already ignores without adding another rule", async () => {
    const f = await changesFixture();
    await writeFile(join(f.directory, ".gitignore"), "*.txt\n");
    await writeFile(join(f.directory, "file.txt"), "local edit\n");

    const written = await f.ignore(["file.txt"], null, true);

    expect(await readFile(join(f.directory, ".gitignore"), "utf8")).toBe(
      "*.txt\n",
    );
    expect(written.changes.staged).toMatchObject([
      { path: "file.txt", status: "D" },
    ]);
  });
});

describe("clean filters when reading change diffs", () => {
  it("applies a configured Git clean driver on an unstaged LF file", async () => {
    const f = await changesFixture();
    await f.git("config", "filter.unset.clean", "tr a-z A-Z");
    await writeFile(
      join(f.directory, ".gitattributes"),
      "file.txt filter=unset\n",
    );
    await writeFile(join(f.directory, "file.txt"), "one\ntwo\nthree\n");

    const diff = await f.diff("unstaged", false, "file.txt");

    expect(diff.after).toBe("ONE\nTWO\nTHREE\n");
  });
});

async function caseInsensitiveFileSystem() {
  const directory = await mkdtemp(join(tmpdir(), "rebase-case-"));
  try {
    await writeFile(join(directory, "Probe"), "");
    return await access(join(directory, "probe")).then(
      () => true,
      () => false,
    );
  } finally {
    await removeTemporaryDirectory(directory);
  }
}

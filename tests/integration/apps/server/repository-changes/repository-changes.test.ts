import { execFile } from "node:child_process";
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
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
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { RouteInput } from "#contracts/environment-connection/environment-route.contract.ts";
import {
  type ChangeSelection,
  type ChangesMutated,
  type ChangesScope,
  type IgnorePaths,
  ignoreTracked,
  type MutateChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { RepositoryPullApi } from "#contracts/repository-pull/repository-pull.contract.ts";
import { RepositoryReflogApi } from "#contracts/repository-reflog/repository-reflog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryStashesApi } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import type { GitCommand } from "#server/adapters/local-git/git-commands.ts";
import {
  createRepository,
  expectedCheckout,
  fastImport,
  git,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";
import { hunkLines } from "#web/features/file-diff/diff-lines.ts";
import { createChangeDiffModel } from "#web/features/file-diff/diff-model.ts";

const exec = promisify(execFile);
async function fixture(
  initial = true,
  afterCommand?: (command: GitCommand) => Promise<void>,
) {
  const environment = await openTestEnvironment({
    git: (runner) => ({
      ...runner,
      run: async (command) => {
        const output = await runner.run(command);
        await afterCommand?.(command);
        return output;
      },
    }),
  });
  const directory = join(environment.home, "repository");
  const git = (...args: string[]) => exec("git", ["-C", directory, ...args]);
  await createRepository(directory, { commits: [] });
  await writeFile(join(directory, "file.txt"), "one\ntwo\nthree\n");
  if (initial) {
    await git("add", ".");
    await git("commit", "-m", "Initial");
  }
  const repositoryId = (await environment.remember(directory)).id;
  const scope: ChangesScope = {
    repositoryId,
    worktreePath: directory,
    amend: false,
  };
  const service = environment.routes(RepositoryChangesApi);
  const read = (amend = false) => service.read({ ...scope, amend });
  const diff = (
    section: "staged" | "unstaged" = "unstaged",
    amend = false,
    path = "file.txt",
    previousPath: string | null = null,
  ) => service.diff({ ...scope, amend, section, path, previousPath });
  const mutate = async (
    action: MutateChanges["action"],
    section: MutateChanges["section"],
    selection: ChangeSelection = { _tag: "All" },
    amend = false,
  ) =>
    service.mutate({
      ...scope,
      amend,
      revision: (await read(amend)).revision,
      action,
      section,
      selection,
    });
  const undo = ({ discarded }: ChangesMutated, amend = false) => {
    if (discarded === null) throw new Error("Nothing was discarded.");
    return service.undoDiscard({ ...scope, amend, discarded });
  };
  const ignore = (
    paths: readonly string[],
    target: IgnorePaths["target"] = "repository",
    untrack = false,
  ) => service.ignore({ ...scope, target, paths, untrack });
  const leaveAmend = async () =>
    service.leaveAmend({ ...scope, revision: (await read(true)).revision });
  return {
    directory,
    git,
    routes: environment.routes,
    service,
    scope,
    read,
    diff,
    mutate,
    undo,
    ignore,
    leaveAmend,
  };
}

describe("working changes through Git", () => {
  it.skipIf(process.platform === "win32")(
    "lists an unreadable untracked file without a line count",
    async (context) => {
      const f = await fixture();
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
      const f = await fixture();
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
      const f = await fixture();
      await chmod(join(f.directory, "file.txt"), 0o755);
      expect((await f.diff()).mode).toEqual({ before: "644", after: "755" });
      await writeFile(join(f.directory, "file.txt"), "edited\n");
      await f.git("config", "core.fileMode", "false");
      expect((await f.diff()).mode).toBeUndefined();
    },
  );
  it("counts the lines each changed file adds and removes", async () => {
    const f = await fixture();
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
    const f = await fixture(true, async (command) => {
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
    const f = await fixture(true, async (command) => {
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
  it("keeps an untracked file that was replaced while the discard was prepared", async () => {
    let replaced = false;
    const f = await fixture(false, async (command) => {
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
    const f = await fixture(false);
    await writeFile(join(f.directory, "empty.txt"), "");
    await writeFile(join(f.directory, "binary.bin"), Buffer.from([0, 255, 1]));
    expect((await f.read()).unstaged).toHaveLength(3);
    await f.mutate("discard", "unstaged");
    expect((await f.read()).unstaged).toEqual([]);
  });
  it("discards untracked files and removes the folders they leave empty", async () => {
    const f = await fixture();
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
  it("applies selected lines to filenames with spaces, quotes and Unicode", async () => {
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
      const f = await fixture();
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
  it("refuses to discard changes that live in a nested repository", async () => {
    const f = await fixture();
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
  it("stages everything but the unresolved conflicts", async () => {
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
    const paths = Array.from({ length: 1_100 }, (_, index) => `${index}.txt`);
    for (const path of paths) await writeFile(join(f.directory, path), "one\n");
    const selection = { _tag: "Files", paths } as const;

    const { changes } = await f.mutate("stage", "unstaged", selection);
    await f.mutate("discard", "staged", selection);

    expect(changes.staged).toHaveLength(1_100);
    expect(await f.read()).toMatchObject({ staged: [], unstaged: [] });
  });
  it("handles an initial commit and partially staged untracked files", async () => {
    const f = await fixture(false);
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
  it("discards staged edits while retaining nonoverlapping unstaged edits", async () => {
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
  it.each(["discard", "stage"] as const)(
    "shows a file whose line endings Git protects but refuses to %s only some of its lines",
    async (action) => {
      const f = await fixture();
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
  it("undoes a staged discard of text in another encoding byte for byte", async () => {
    const f = await fixture();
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
    const f = await fixture();
    await writeFile(join(f.directory, "fresh.txt"), "fresh\n");
    const discarded = await f.mutate("discard", "unstaged");
    await f.git("gc", "--prune=now");

    await expect(f.undo(discarded)).rejects.toMatchObject({ reason: "Gone" });
  });

  it("discards a folder that was replaced by a file only together with that file", async () => {
    const f = await fixture();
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
      const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture(true, async (command) => {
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
    const f = await fixture(true, async (command) => {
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
    const f = await fixture();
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
      const f = await fixture();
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
      const f = await fixture();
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
    const f = await fixture();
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
      const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture(true, async (command) => {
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
    const f = await fixture();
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
    const f = await fixture();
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
  it("keeps an ignored new file in Changes after it is unstaged", async () => {
    const f = await fixture();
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
  it("discards and restores a file marked with git add --intent-to-add", async () => {
    const f = await fixture();
    await writeFile(join(f.directory, "new.txt"), "new\n");
    await f.git("add", "--intent-to-add", "new.txt");
    const before = await f.read();

    const discarded = await f.mutate("discard", "unstaged");
    const undone = await f.undo(discarded);

    expect(discarded.changes.unstaged).toEqual([]);
    expect(undone.changes.unstaged).toEqual(before.unstaged);
  });
  it("refuses to undo a discard over later edits", async () => {
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
  it("prefills the amend message without the signature check Git is set to print", async () => {
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture(true, async (command) => {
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
    const f = await fixture();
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
    const f = await fixture();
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
  it.each(["unstaged", "staged"] as const)(
    "discards %s nested edits when Git omits diff prefixes",
    async (section) => {
      const f = await fixture();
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
    const f = await fixture();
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
  it("tracks index-only edits in the linked worktree's own index", async () => {
    const f = await fixture();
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
    const f = await fixture();
    await writeFile(join(f.directory, "file.txt"), "unwritten edit\n");
    const objects = async () => (await f.git("count-objects", "-v")).stdout;
    const before = await objects();
    expect((await f.diff()).after).toBe("unwritten edit\n");
    expect(await objects()).toBe(before);
  });
  it("handles binary and literal pathspec filenames at whole-file level", async () => {
    const f = await fixture();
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

describe("taking changes out of the last commit through Git", () => {
  const numbered = (edits: Readonly<Record<number, string>> = {}) =>
    Array.from(
      { length: 30 },
      (_, index) => `${edits[index + 1] ?? `line ${index + 1}`}\n`,
    ).join("");
  const committed = { 2: "FIRST", 15: "SECOND" };
  async function amendFixture() {
    const f = await fixture();
    const file = join(f.directory, "file.txt");
    await writeFile(file, numbered());
    await f.git("commit", "-am", "Parent");
    await writeFile(file, numbered(committed));
    await writeFile(join(f.directory, "created.txt"), "created\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "Latest message");
    const stage = async (edits: Readonly<Record<number, string>>) => {
      await writeFile(file, numbered(edits));
      await f.git("add", "file.txt");
    };
    const lines = async (
      action: "unstage" | "discard",
      line: number | readonly number[],
      path = "file.txt",
    ) => {
      const { revision, before } = await f.diff("staged", true, path);
      return f.mutate(
        action,
        "staged",
        {
          _tag: "Lines",
          path,
          revision,
          lines: [line]
            .flat()
            .flatMap((number) =>
              before === null ? [`+${number}`] : [`-${number}`, `+${number}`],
            ),
        },
        true,
      );
    };
    const whole = (action: "unstage" | "discard", path = "file.txt") =>
      f.mutate(action, "staged", { _tag: "Files", paths: [path] }, true);
    const index = async (path = "file.txt") =>
      (await f.git("show", `:${path}`)).stdout;
    const commit = async (name = "HEAD") =>
      (await f.git("rev-parse", name)).stdout.trim();
    return { ...f, file, stage, lines, whole, index, commit };
  }

  type AmendFixture = Awaited<ReturnType<typeof amendFixture>>;
  const startOperation = async (
    f: AmendFixture,
    operation: RouteInput<typeof RepositoryOperationsApi.start>["operation"],
  ) =>
    f.routes(RepositoryOperationsApi).start({
      ...f.scope,
      ...(await expectedCheckout(f.directory)),
      operation,
    });

  it("puts whole files back when Amend is left and keeps the other staged files", async () => {
    const f = await amendFixture();
    await writeFile(join(f.directory, "kept.txt"), "kept\n");
    await f.git("add", ".");
    expect((await f.read(true)).message).toBe("Latest message");
    await f.mutate(
      "unstage",
      "staged",
      { _tag: "Files", paths: ["file.txt", "created.txt"] },
      true,
    );
    expect((await f.read()).amending).toBe(true);

    const left = await f.leaveAmend();

    expect(left.changes.amending).toBe(false);
    expect(left.changes.staged.map((file) => file.path)).toEqual(["kept.txt"]);
    expect(left.changes.unstaged).toEqual([]);
    expect(await readFile(f.file, "utf8")).toBe(numbered(committed));
  });
  it("puts both sides of a rename back when Amend is left", async () => {
    const f = await fixture();
    await f.git("mv", "file.txt", "renamed.txt");
    await f.git("commit", "-m", "Rename");
    await f.mutate("unstage", "staged", { _tag: "All" }, true);

    const left = await f.leaveAmend();

    expect([...left.changes.staged, ...left.changes.unstaged]).toEqual([]);
  });
  it("keeps fresh staged edits of a file whose committed lines were unstaged", async () => {
    const f = await amendFixture();
    await f.stage({ ...committed, 28: "FRESH" });
    await writeFile(f.file, numbered(committed));
    await f.lines("unstage", 2);
    await f.lines("unstage", 15);
    expect(await f.index()).toBe(numbered({ 28: "FRESH" }));

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ ...committed, 28: "FRESH" }));
  });
  it("keeps a fresh staged edit unstaged after its lines were unstaged in Amend", async () => {
    const f = await amendFixture();
    await f.stage({ ...committed, 28: "FRESH" });
    const first = await f.lines("unstage", 28);
    expect(first.changes.amending).toBe(false);
    await f.lines("unstage", 2);

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered(committed));
  });
  it("keeps edits staged after lines were taken, and the rest of the commit staged as committed", async () => {
    const f = await amendFixture();
    await f.lines("unstage", 2);
    await f.stage({ 15: "SECOND", 28: "LATER" });
    await writeFile(f.file, numbered({ 28: "LATER STILL" }));

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ ...committed, 28: "LATER" }));
  });
  it("leaves a fresh line unstaged when it was unstaged together with a newer edit of a committed line", async () => {
    const f = await amendFixture();
    await f.stage({ ...committed, 15: "NEWER", 19: "FRESH" });
    await f.lines("unstage", [15, 19]);
    expect(await f.index()).toBe(numbered({ 2: "FIRST" }));

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ ...committed, 15: "NEWER" }));
  });
  it("keeps a fresh staged line that touches the re-edited committed line that was unstaged", async () => {
    const f = await amendFixture();
    await f.stage({ ...committed, 15: "NEWER", 16: "FRESH" });
    await f.lines("unstage", 15);

    await f.leaveAmend();

    expect(await f.index()).toBe(
      numbered({ ...committed, 15: "NEWER", 16: "FRESH" }),
    );
  });
  it("keeps the missing final newline and carriage returns of a file with overlapping lines", async () => {
    const f = await amendFixture();
    const text = (edits: Readonly<Record<number, string>>) =>
      numbered(edits).replaceAll("\n", "\r\n").slice(0, -2);
    const store = async (edits: Readonly<Record<number, string>>) => {
      await writeFile(f.file, text(edits));
      await f.git("add", "file.txt");
    };
    await store({});
    await f.git("commit", "-m", "Parent");
    await store({ 15: "SECOND", 30: "LAST" });
    await f.git("commit", "-m", "Head");
    await store({ 15: "SECOND", 30: "NEWER", 19: "FRESH" });
    await f.lines("unstage", [19, 30]);

    await f.leaveAmend();

    expect(await f.index()).toBe(text({ 15: "SECOND", 30: "NEWER" }));
  });
  it("keeps a staged revert of other committed lines", async () => {
    const f = await amendFixture();
    await f.stage({ 2: "FIRST" });
    await writeFile(f.file, numbered(committed));

    await f.lines("unstage", 2);
    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ 2: "FIRST" }));
  });
  it.each([
    { name: "away from", line: 2 },
    { name: "next to", line: 30 },
  ])(
    "keeps a fresh staged line of a file the commit added when a line $name it was unstaged",
    async ({ line }) => {
      const f = await amendFixture();
      const added = join(f.directory, "added.txt");
      await writeFile(added, numbered());
      await f.git("add", ".");
      await f.git("commit", "--amend", "--no-edit");
      await writeFile(added, `${numbered()}fresh\n`);
      await f.git("add", ".");
      await f.lines("unstage", line, "added.txt");
      expect(await f.index("added.txt")).not.toContain(`line ${line}\n`);

      await f.leaveAmend();

      expect(await f.index("added.txt")).toBe(`${numbered()}fresh\n`);
    },
  );
  it("leaves the unstaged lines of a new file that is not in the commit unstaged", async () => {
    const f = await amendFixture();
    await writeFile(join(f.directory, "new.txt"), numbered());
    await f.git("add", ".");
    const { changes } = await f.lines("unstage", 2, "new.txt");
    const staged = await f.index("new.txt");

    await f.leaveAmend();

    expect(changes.amending).toBe(false);
    expect(await f.index("new.txt")).toBe(staged);
  });
  it("puts a file the commit deleted back to deleted after some lines were unstaged", async () => {
    const f = await amendFixture();
    await f.git("rm", "--quiet", "file.txt");
    await f.git("commit", "--amend", "--no-edit");
    const { revision } = await f.diff("staged", true);
    await f.mutate(
      "unstage",
      "staged",
      { _tag: "Lines", path: "file.txt", revision, lines: ["-1", "-2"] },
      true,
    );
    expect(await f.index()).toBe("line 1\nline 2\n");

    const { changes } = await f.leaveAmend();

    expect([...changes.staged, ...changes.unstaged]).toEqual([]);
  });
  it("keeps what is staged when it overlaps the lines taken out", async () => {
    const f = await amendFixture();
    await f.whole("unstage");
    await f.stage({ 2: "OVERLAPPING" });

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ 2: "OVERLAPPING" }));
  });
  it("puts back the committed mode under later edits and keeps later binary content", async () => {
    const f = await fixture();
    const [script, binary] = ["file.txt", "image.bin"];
    const store = (path: string, content: string | Buffer, mode = "-x") =>
      writeFile(join(f.directory, path), content)
        .then(() => f.git("add", path))
        .then(() => f.git("update-index", `--chmod=${mode}`, path));
    await store(binary, Buffer.from([0, 1]));
    await f.git("commit", "-m", "Parent");
    await store(script, "one\ntwo\nthree\n", "+x");
    await store(binary, Buffer.from([0, 2]));
    await f.git("commit", "-m", "Head");
    await f.mutate("unstage", "staged", { _tag: "All" }, true);
    await store(script, "one\ntwo\nLATER\n");
    await store(binary, Buffer.from([0, 3]));
    const later = (await f.git("rev-parse", `:${binary}`)).stdout;

    await f.leaveAmend();

    expect((await f.git("ls-files", "--stage", script)).stdout).toMatch(
      /^100755 /,
    );
    expect((await f.git("show", `:${script}`)).stdout).toBe(
      "one\ntwo\nLATER\n",
    );
    expect((await f.git("rev-parse", `:${binary}`)).stdout).toBe(later);
  });
  it("keeps a file staged where a taken file's folder was", async () => {
    const f = await fixture();
    await mkdir(join(f.directory, "folder"));
    await writeFile(join(f.directory, "folder", "nested.txt"), "nested\n");
    await f.git("add", ".");
    await f.git("commit", "-m", "Folder");
    await f.mutate("unstage", "staged", { _tag: "All" }, true);
    await rm(join(f.directory, "folder"), { recursive: true });
    await writeFile(join(f.directory, "folder"), "a file now\n");
    await f.git("add", "folder");

    await f.leaveAmend();

    expect((await f.git("show", ":folder")).stdout).toBe("a file now\n");
  });
  it("leaves the index alone on another commit", async () => {
    const f = await amendFixture();
    const before = await f.read(true);
    await f.whole("unstage");
    await f.git("commit", "-m", "Outside");
    expect((await f.read(true)).revision).not.toBe(before.revision);
    await f.stage({ 9: "NEWER" });
    await writeFile(f.file, numbered({ 9: "NEWER STILL" }));

    expect((await f.read()).amending).toBe(false);
    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ 9: "NEWER" }));
  });
  it("forgets what Amend took once it is committed or its record cannot be read", async () => {
    const f = await amendFixture();
    const record = join(f.directory, ".git", "rebase-amend.json");
    const { changes } = await f.whole("unstage");
    await f.service.commit({
      ...f.scope,
      amend: true,
      revision: changes.revision,
      message: "Amended",
    });
    await expect(access(record)).rejects.toMatchObject({ code: "ENOENT" });

    await writeFile(record, "{");
    expect((await f.read()).amending).toBe(false);
    await f.whole("unstage", "created.txt");
    await f.leaveAmend();

    expect((await f.read()).staged).toEqual([]);
    expect(await f.index("created.txt")).toBe("created\n");
  });
  it("refuses to unstage a file whose place newer staged files took", async () => {
    const f = await amendFixture();
    await rm(f.file);
    await mkdir(f.file);
    await writeFile(join(f.file, "a.txt"), "a\n");
    await writeFile(join(f.file, "b.txt"), "only staged\n");
    await f.git("add", ".");
    await writeFile(join(f.file, "b.txt"), "edited again\n");

    await expect(f.whole("unstage")).rejects.toMatchObject({
      reason: "Conflict",
    });

    expect(await f.index("file.txt/b.txt")).toBe("only staged\n");

    const { staged } = await f
      .mutate("unstage", "staged", {
        _tag: "Files",
        paths: ["file.txt/a.txt"],
      })
      .then(({ changes }) => changes);
    expect(staged.map(({ path }) => path)).toEqual([
      "file.txt",
      "file.txt/b.txt",
    ]);
  });
  const revertStaged = async (f: AmendFixture) =>
    startOperation(f, {
      _tag: "Revert",
      commits: [await f.commit()],
      mainline: null,
      commit: false,
    });
  it.each<{
    name: string;
    prepare?: (f: AmendFixture) => Promise<unknown>;
    run: (f: AmendFixture) => Promise<unknown>;
  }>([
    { name: "a revert", run: revertStaged },
    {
      name: "applying a stash",
      prepare: async (f) => {
        await writeFile(f.file, numbered());
        await f.git("stash");
      },
      run: async (f) =>
        f.routes(RepositoryStashesApi).apply({
          ...f.scope,
          oid: await f.commit("refs/stash"),
          restoreIndex: false,
          drop: false,
        }),
    },
    {
      name: "checking out another branch",
      prepare: (f) => f.git("branch", "older", "HEAD~"),
      run: (f) =>
        f.routes(RepositoryRefsApi).checkout({
          ...f.scope,
          target: { _tag: "LocalBranch", name: "older" },
        }),
    },
    {
      name: "a reset",
      run: async (f) =>
        f.routes(RepositoryReflogApi).reset({
          ...f.scope,
          branch: "main",
          target: await f.commit("HEAD~"),
          mode: "mixed",
          expectedHead: await f.commit(),
        }),
    },
    {
      name: "a pull that merges",
      prepare: async (f) => {
        const created = join(f.directory, "created.txt");
        const save = async (content: string, other: string) => {
          await writeFile(f.file, content);
          await writeFile(created, other);
          await f.git("commit", "-am", other);
        };
        await f.git("switch", "-c", "upstream");
        await save(numbered(), "theirs\n");
        await f.git("switch", "main");
        await f.git("branch", "--set-upstream-to=upstream");
        await save(numbered(), "ours\n");
        await save(numbered(committed), "ours again\n");
      },
      run: async (f) =>
        f.routes(RepositoryPullApi).pull({
          ...f.scope,
          branch: "main",
          strategy: { kind: "merge", upstream: await f.commit("upstream") },
        }),
    },
  ])("refuses $name until Amend is left", async ({ prepare, run }) => {
    const f = await amendFixture();
    await prepare?.(f);
    await f.whole("unstage");
    const head = await f.commit();

    await expect(run(f)).rejects.toMatchObject({
      reason: "Incompatible",
      detail: "Commit or turn off Amend first.",
    });

    expect(await f.commit()).toBe(head);
    await f.leaveAmend();
    expect(await f.index()).toBe(numbered(committed));
    await run(f);
  });
  it("does not continue a cherry-pick that was staged elsewhere until Amend is left", async () => {
    const f = await amendFixture();
    const created = join(f.directory, "created.txt");
    await f.git("switch", "-c", "picked");
    await writeFile(created, "theirs\n");
    await f.git("commit", "-am", "Conflict");
    await writeFile(f.file, numbered());
    await f.git("commit", "-am", "Undo");
    await f.git("switch", "main");
    await writeFile(created, "ours\n");
    await f.git("commit", "-a", "--amend", "--no-edit");
    await f.whole("unstage");
    await expect(
      f.git("cherry-pick", "--no-commit", "picked~", "picked"),
    ).rejects.toBeDefined();
    await f.git("checkout", "--ours", "created.txt");
    await f.git("add", "created.txt");
    const operations = f.routes(RepositoryOperationsApi);
    const proceed = async () => {
      const { revision } = await operations.read(f.scope);
      return operations.execute({ ...f.scope, revision, action: "continue" });
    };

    await expect(proceed()).rejects.toMatchObject({
      detail: "Commit or turn off Amend first.",
    });

    await f.leaveAmend();
    await proceed();
    expect(await f.index()).toBe(numbered());
  });
  it("stages the whole revert of the last commit once Amend is left", async () => {
    const f = await amendFixture();
    await f.whole("unstage");
    await f.leaveAmend();

    await revertStaged(f);

    const { staged, amending } = await f.read();
    expect(staged.map((file) => file.path)).toEqual([
      "created.txt",
      "file.txt",
    ]);
    expect(amending).toBe(false);
  });
  it("can still leave Amend after another branch at the same commit was checked out", async () => {
    const f = await amendFixture();
    await f.whole("unstage");
    await f.git("switch", "-c", "other");

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered(committed));
  });
  it("puts the other lines back when a fresh staged edit of the last commit's line was discarded", async () => {
    const f = await amendFixture();
    await f.stage({ ...committed, 19: "THIRD" });
    await f.git("commit", "--amend", "--no-edit");
    await f.stage({ ...committed, 15: "NEWER", 19: "THIRD" });
    await f.lines("unstage", 2);
    await f.lines("discard", [15, 19]);

    await f.leaveAmend();

    expect(await f.index()).toBe(numbered({ 2: "FIRST", 19: "THIRD" }));
  });
  it("offers Continue at a rebase stop only once Amend is left, and aborting ends Amend", async () => {
    const f = await amendFixture();
    const tip = await f.commit();
    const todo = ".git/edit-todo.sh";
    await writeFile(
      join(f.directory, todo),
      `#!/bin/sh\nprintf "edit ${tip}\\n" > "$1"\n`,
      {
        mode: 0o755,
      },
    );
    await f.git("config", "sequence.editor", `sh ${todo}`);
    await f.git("rebase", "-i", "HEAD~");
    const operations = f.routes(RepositoryOperationsApi);
    await f.whole("unstage");
    await f.git("add", "file.txt");
    const stopped = await operations.read(f.scope);
    expect(stopped.actions.find(({ action }) => action === "continue")).toEqual(
      {
        action: "continue",
        enabled: false,
        reason: "Commit or turn off Amend first.",
      },
    );

    await operations.execute({
      ...f.scope,
      revision: stopped.revision,
      action: "abort",
    });

    expect(await f.commit()).toBe(tip);
    expect((await f.read()).amending).toBe(false);
  });
  it("restores files and pulls a branch that is not checked out while Amend is on", async () => {
    const f = await amendFixture();
    await f.git("branch", "upstream");
    await f.git("branch", "older", "HEAD~");
    await f.git("branch", "--set-upstream-to=upstream", "older");
    await f.whole("unstage", "created.txt");

    await f.routes(RepositoryPullApi).pull({ ...f.scope, branch: "older" });
    await f.routes(CommitInspectionApi).restore({
      ...f.scope,
      oid: await f.commit(),
      source: "parent",
      paths: ["file.txt"],
    });

    expect(await f.commit("older")).toBe(await f.commit("upstream"));
    expect(await readFile(f.file, "utf8")).toBe(numbered());
  });
  it("does not leave an Amend that changed since it was shown", async () => {
    const f = await amendFixture();
    await f.whole("unstage");
    const { revision } = await f.read(true);
    await f.leaveAmend();
    await f.whole("unstage", "created.txt");

    await expect(
      f.service.leaveAmend({ ...f.scope, revision }),
    ).rejects.toMatchObject({ reason: "Stale" });

    expect((await f.read()).amending).toBe(true);
  });
  it("does not take files out of the last commit while a merge is in progress", async () => {
    const f = await amendFixture();
    const created = join(f.directory, "created.txt");
    await f.git("switch", "-c", "theirs");
    await writeFile(created, "theirs\n");
    await f.git("commit", "-am", "Theirs");
    await f.git("switch", "main");
    await writeFile(created, "ours\n");
    await f.git("commit", "-a", "--amend", "--no-edit");
    await expect(f.git("merge", "theirs")).rejects.toBeDefined();
    await writeFile(created, "resolved\n");
    await f.git("add", "created.txt");

    await expect(f.whole("unstage")).rejects.toMatchObject({
      detail: "Cannot unstage while merge is in progress.",
    });

    expect(await f.index()).toBe(numbered(committed));
  });
  it("notices another branch at the same commit", async () => {
    const f = await fixture();
    const { revision } = await f.read();
    await f.git("switch", "-c", "other");

    await expect(
      f.service.mutate({
        ...f.scope,
        revision,
        action: "stage",
        section: "unstaged",
        selection: { _tag: "All" },
      }),
    ).rejects.toMatchObject({ reason: "Stale" });
  });
  it.each([
    { name: "nothing else", staged: committed },
    { name: "a fresh edit", staged: { ...committed, 28: "FRESH" } },
    { name: "a newer edit of a committed line", staged: { 2: "NEWER" } },
    { name: "a revert of a committed line", staged: { 2: "FIRST" } },
  ])(
    "undoes a discard made in Amend with $name staged, before and after Amend is left",
    async ({ staged }) => {
      const f = await amendFixture();
      await f.stage(staged);
      const discard = await f.whole("discard");
      await f.leaveAmend();
      expect(await f.index()).toBe(numbered(committed));

      await f.undo(discard);

      expect(await f.index()).toBe(numbered(staged));
      expect(await readFile(f.file, "utf8")).toBe(numbered(staged));

      const again = await f.whole("discard");
      await f.undo(again, true);
      expect(await f.index()).toBe(numbered(staged));
      await f.leaveAmend();
      expect(await f.index()).toBe(numbered(staged));
    },
  );
  it("keeps a revert staged after Amend was left when the discard is undone", async () => {
    const f = await amendFixture();
    const discard = await f.whole("discard");
    await f.leaveAmend();
    await f.git("add", "file.txt");

    await f.undo(discard);

    expect(await f.index()).toBe(numbered());
    expect(await readFile(f.file, "utf8")).toBe(numbered(committed));
  });
  it("undoes a discard of a new file after Amend is left", async () => {
    const f = await amendFixture();
    const created = join(f.directory, "created.txt");
    await writeFile(created, "edited\n");
    await f.git("add", ".");
    const discard = await f.whole("discard", "created.txt");
    await f.leaveAmend();

    await f.undo(discard);

    expect((await f.git("show", ":created.txt")).stdout).toBe("edited\n");
    expect(await readFile(created, "utf8")).toBe("edited\n");
  });
  it("undoes a staged discard next to edits staged later, and refuses over them", async () => {
    const f = await amendFixture();
    const undoAfter = async (line: number) => {
      await f.stage({ ...committed, 9: "DISCARDED" });
      const discard = await f.mutate("discard", "staged");
      await f.stage({ ...committed, [line]: "LATER" });
      await writeFile(f.file, numbered(committed));
      return f.undo(discard);
    };

    await undoAfter(20);
    expect(await f.index()).toBe(
      numbered({ ...committed, 9: "DISCARDED", 20: "LATER" }),
    );
    await f.git("reset", "--hard");
    await expect(undoAfter(9)).rejects.toMatchObject({ reason: "Conflict" });
    expect(await f.index()).toBe(numbered({ ...committed, 9: "LATER" }));
  });
});

describe("renamed files through Git", () => {
  const original = Array.from({ length: 10 }, (_, i) => `line ${i}\n`).join("");
  const edited = original.replace("line 1\n", "LINE 1\n");
  async function renamed() {
    const f = await fixture();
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
      const f = await fixture();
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
    const f = await fixture();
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
      const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
      const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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
    const f = await fixture();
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

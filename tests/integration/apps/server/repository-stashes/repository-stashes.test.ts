import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import type { StashSection } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  createLocalGitCommandRunner,
  type GitCommandRunner,
} from "#server/adapters/local-git/git-commands.ts";
import { readRepositoryChanges } from "#server/features/repository-changes/repository-changes.ts";
import { createGitLfs } from "#server/features/repository-lfs/git-lfs.ts";
import {
  applyStash,
  dropStash,
  readStashContents,
} from "#server/features/repository-stashes/repository-stashes.ts";
import { saveStash } from "#server/features/repository-stashes/save-stash.ts";
import {
  listStashes,
  storeEntry,
} from "#server/features/repository-stashes/stash-entries.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { interruptGit } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

const repositoryId = "00000000-0000-4000-8000-000000000001";
const runner = createLocalGitCommandRunner();
const directories: string[] = [];
const lines = (...values: readonly string[]) => `${values.join("\n")}\n`;

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => removeTemporaryDirectory(path)),
  );
});

describe("repository stashes", () => {
  it("lists named, automatic, unnamed and Git autostash stashes with their untracked files", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "a.txt", lines("one", "two changed", "three"));
    await git(worktreePath, "add", "a.txt");
    await git(worktreePath, "stash", "push", "-m", "Staged work");
    await edit(worktreePath, "notes.md", "notes\n");
    await git(
      worktreePath,
      "stash",
      "push",
      "--include-untracked",
      "-m",
      "rebase-auto-stash:3f1c2a9e-1b2c-4d5e-8f90-123456789abc before checking out topic",
    );
    await edit(worktreePath, "b.txt", "b changed\n");
    await git(worktreePath, "stash", "push");
    await edit(worktreePath, "b.txt", "b kept by a pull\n");
    const kept = await git(worktreePath, "stash", "create", "autostash");
    await git(worktreePath, "stash", "store", "-m", "autostash", kept.trim());

    const { stashes } = await listStashes(runner, worktreePath);

    expect(stashes).toMatchObject([
      { name: "Changes on main", named: true, auto: false, branch: "main" },
      {
        name: "WIP on main",
        named: false,
        auto: false,
        branch: "main",
        staged: false,
      },
      {
        name: "Before checking out topic",
        auto: true,
        branch: "main",
        staged: false,
      },
      { name: "Staged work", named: true, auto: false, staged: true },
    ]);
    const contents = await readStashContents(runner, {
      repositoryId,
      worktreePath,
      oid: stashes[2]?.oid ?? "",
    });
    expect(contents.files).toEqual([
      {
        path: "notes.md",
        previousPath: null,
        status: "A",
        lines: { added: 1, removed: 0 },
        lfs: false,
        untracked: true,
      },
    ]);
  });

  it("applies with the staged state, moves the stash to the top, and pops", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "a.txt", lines("one", "two staged", "three"));
    await git(worktreePath, "add", "a.txt");
    await git(worktreePath, "stash", "push", "-m", "Staged");
    await edit(worktreePath, "b.txt", "b changed\n");
    await git(worktreePath, "stash", "push", "-m", "Newer");
    const staged = await stashOid(worktreePath, "Staged");

    await expect(
      applyStash(runner, {
        repositoryId,
        worktreePath,
        oid: staged,
        restoreIndex: true,
        drop: false,
      }),
    ).resolves.toEqual({ conflicts: 0 });

    await expect(
      git(worktreePath, "diff", "--cached", "--name-only"),
    ).resolves.toBe("a.txt");
    expect((await names(worktreePath))[0]).toBe("Staged");
    await git(worktreePath, "reset", "--hard", "--quiet");
    await applyStash(runner, {
      repositoryId,
      worktreePath,
      oid: staged,
      restoreIndex: false,
      drop: true,
    });
    await expect(names(worktreePath)).resolves.toEqual(["Newer"]);
    await expect(
      git(worktreePath, "diff", "--cached", "--name-only"),
    ).resolves.toBe("");
  });

  it("keeps a stash meant for a branch that is no longer checked out", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "b.txt", "b changed\n");
    await git(worktreePath, "stash", "push", "-m", "Left behind");
    const oid = await stashOid(worktreePath, "Left behind");
    await git(worktreePath, "switch", "--quiet", "-c", "other");

    await expect(
      applyStash(runner, {
        repositoryId,
        worktreePath,
        oid,
        restoreIndex: true,
        drop: true,
        onlyOn: "main",
      }),
    ).rejects.toMatchObject({ reason: "Incompatible" });

    await expect(names(worktreePath)).resolves.toEqual(["Left behind"]);
    await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe("");
  });

  it("keeps a stash whose pop conflicts and reports the conflicted files", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "a.txt", lines("one", "two stashed", "three"));
    await git(worktreePath, "stash", "push", "-m", "Conflicting");
    await edit(worktreePath, "a.txt", lines("one", "two committed", "three"));
    await git(worktreePath, "commit", "-qam", "change two");
    const oid = await stashOid(worktreePath, "Conflicting");

    await expect(
      applyStash(runner, {
        repositoryId,
        worktreePath,
        oid,
        restoreIndex: false,
        drop: true,
      }),
    ).resolves.toEqual({ conflicts: 1 });
    await expect(names(worktreePath)).resolves.toEqual(["Conflicting"]);
  });

  it("refuses to apply a stash over unresolved conflicts instead of reporting them as its own", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "b.txt", "b stashed\n");
    await git(worktreePath, "stash", "push", "-m", "Waiting");
    await edit(worktreePath, "a.txt", "stashed\n");
    await git(worktreePath, "stash", "push", "-m", "Conflicting");
    await edit(worktreePath, "a.txt", "committed\n");
    await git(worktreePath, "commit", "-qam", "change a");
    await expect(git(worktreePath, "stash", "apply")).rejects.toThrow();

    await expect(
      applyStash(runner, {
        repositoryId,
        worktreePath,
        oid: await stashOid(worktreePath, "Waiting"),
        restoreIndex: false,
        drop: true,
      }),
    ).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "Incompatible",
    });

    await expect(names(worktreePath)).resolves.toContain("Waiting");
  });

  it("refuses to apply a stash over local edits and keeps both", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "a.txt", "stashed\n");
    await git(worktreePath, "stash", "push", "-m", "Waiting");
    await edit(worktreePath, "a.txt", "only copy\n");

    await expect(
      applyStash(runner, {
        repositoryId,
        worktreePath,
        oid: await stashOid(worktreePath, "Waiting"),
        restoreIndex: false,
        drop: true,
      }),
    ).rejects.toEqual({ _tag: "StashRejected", reason: "LocalChanges" });

    await expect(names(worktreePath)).resolves.toEqual(["Waiting"]);
    await expect(readFile(join(worktreePath, "a.txt"), "utf8")).resolves.toBe(
      "only copy\n",
    );
  });

  it("refuses to stash on a branch without commits", async () => {
    const worktreePath = await fixture();
    await git(worktreePath, "switch", "--orphan", "empty");
    await edit(worktreePath, "notes.md", "only copy\n");

    await expect(save(worktreePath, "unstaged", ["notes.md"])).rejects.toEqual({
      _tag: "StashRejected",
      reason: "Unborn",
    });

    await expect(
      readFile(join(worktreePath, "notes.md"), "utf8"),
    ).resolves.toBe("only copy\n");
  });

  it("keeps a staged submodule commit even when Git ignores submodules", async () => {
    const worktreePath = await fixture();
    const library = join(worktreePath, "library");
    await createRepository(library, { commits: ["one", "two"] });
    const [first = "", second = ""] = (
      await git(library, "rev-parse", "main~1", "main")
    ).split("\n");
    await git(library, "checkout", "--quiet", "--detach", first);
    await git(worktreePath, "add", "library");
    await git(worktreePath, "commit", "-qm", "add a library");
    await git(worktreePath, "config", "diff.ignoreSubmodules", "all");
    await git(
      worktreePath,
      "update-index",
      "--cacheinfo",
      `160000,${second},library`,
    );

    const { oid } = await save(worktreePath, "staged", ["library"]);

    expect(await git(worktreePath, "rev-parse", `${oid}^2:library`)).toBe(
      second,
    );
  });

  it("drops a stash by identity after the list moved and puts it back with its message", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "a.txt", "first\n");
    await git(worktreePath, "stash", "push", "-m", "First");
    const first = await stashOid(worktreePath, "First");
    await edit(worktreePath, "b.txt", "second\n");
    await git(worktreePath, "stash", "push", "-m", "Second");

    const { subject } = await dropStash(runner, {
      repositoryId,
      worktreePath,
      oid: first,
    });

    await expect(names(worktreePath)).resolves.toEqual(["Second"]);
    await expect(
      dropStash(runner, { repositoryId, worktreePath, oid: first }),
    ).rejects.toMatchObject({ _tag: "StashMissing" });

    await storeEntry(runner, worktreePath, { oid: first, subject });
    await expect(names(worktreePath)).resolves.toEqual(["First", "Second"]);
  });

  it("stashes only the unstaged part of a file and keeps its staged part", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "a.txt", lines("one staged", "two", "three"));
    await git(worktreePath, "add", "a.txt");
    await edit(
      worktreePath,
      "a.txt",
      lines("one staged", "two", "three unstaged"),
    );

    await save(worktreePath, "unstaged", ["a.txt"], { name: "Tail" });

    await expect(readFile(join(worktreePath, "a.txt"), "utf8")).resolves.toBe(
      lines("one staged", "two", "three"),
    );
    await expect(
      git(worktreePath, "diff", "--cached", "--name-only"),
    ).resolves.toBe("a.txt");
    await expect(
      git(worktreePath, "stash", "list", "--format=%gs"),
    ).resolves.toBe("On main: Tail");
    await git(worktreePath, "reset", "--hard", "--quiet");
    await git(worktreePath, "stash", "pop", "--quiet");
    await expect(readFile(join(worktreePath, "a.txt"), "utf8")).resolves.toBe(
      lines("one", "two", "three unstaged"),
    );
  });

  it("stashes staged changes and untracked files that come back on apply", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "b.txt", "b staged\n");
    await git(worktreePath, "add", "b.txt");
    await edit(worktreePath, "notes.md", "notes\n");

    await save(worktreePath, "staged", ["b.txt"]);
    await save(worktreePath, "unstaged", ["notes.md"], {
      into: await stashOid(worktreePath, "WIP on main"),
    });

    await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe("");
    await expect(names(worktreePath)).resolves.toEqual(["WIP on main"]);
    await git(worktreePath, "stash", "apply", "--index", "--quiet");
    await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe(
      ["M  b.txt", "?? notes.md"].join("\n"),
    );
  });

  it("stashes staged and unstaged changes together and brings both back as they were", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "gone.txt", "gone\n");
    await edit(worktreePath, "loose.txt", "loose\n");
    await git(worktreePath, "add", ".");
    await git(worktreePath, "commit", "-qm", "more files");
    await edit(worktreePath, "a.txt", lines("one", "two staged", "three"));
    await git(worktreePath, "add", "a.txt");
    await edit(worktreePath, "a.txt", lines("one", "two edited", "three"));
    await git(worktreePath, "mv", "b.txt", "moved.txt");
    await git(worktreePath, "rm", "--quiet", "gone.txt");
    await git(worktreePath, "rm", "--quiet", "--cached", "loose.txt");
    await edit(worktreePath, "notes.md", "notes\n");
    await createRepository(join(worktreePath, "nested"), {
      commits: ["nested"],
    });
    const status = () => git(worktreePath, "status", "--porcelain");
    const before = await status();

    await save(worktreePath, "all", [
      "a.txt",
      "moved.txt",
      "gone.txt",
      "loose.txt",
      "notes.md",
      "nested/",
    ]);

    expect(await status()).toBe("?? nested/");
    expect(await readFile(join(worktreePath, "loose.txt"), "utf8")).toBe(
      "loose\n",
    );
    await git(worktreePath, "stash", "pop", "--index", "--quiet");
    expect(await status()).toBe(before);
    expect(await git(worktreePath, "show", ":a.txt")).toBe(
      lines("one", "two staged", "three").trim(),
    );
    expect(await readFile(join(worktreePath, "a.txt"), "utf8")).toBe(
      lines("one", "two edited", "three"),
    );
  });

  it("leaves staged files alone when they change while everything is stashed", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "b.txt", "b staged\n");
    await git(worktreePath, "add", "b.txt");
    await edit(worktreePath, "a.txt", "a edited\n");

    await expect(
      save(worktreePath, "all", ["a.txt", "b.txt"], {
        git: {
          ...runner,
          run: async (command) => {
            if (command.arguments.join(" ").startsWith("diff --cached --quiet"))
              await stageElsewhere(worktreePath);
            return runner.run(command);
          },
        },
      }),
    ).rejects.toMatchObject({ reason: "Stale" });

    expect(await git(worktreePath, "status", "--porcelain")).toBe(
      "M  b.txt\nA  later.txt",
    );
    expect(await names(worktreePath)).toEqual(["WIP on main"]);
  });

  it.each(["staged", "unstaged"] as const)(
    "brings back %s text in another encoding byte for byte",
    async (section) => {
      const worktreePath = await fixture();
      const path = join(worktreePath, "a.txt");
      const edited = Buffer.from("one\ncaf\u00e9\nthree\n", "latin1");
      await writeFile(path, edited);
      if (section === "staged") await git(worktreePath, "add", "a.txt");

      await save(worktreePath, section, ["a.txt"]);

      await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe(
        "",
      );
      await git(worktreePath, "stash", "pop", "--quiet");
      await expect(readFile(path)).resolves.toEqual(edited);
    },
  );

  it("stashes more changed paths than one Windows command line holds", async () => {
    const worktreePath = await fixture();
    const paths = Array.from(
      { length: 300 },
      (_, index) => `${"long-name-".repeat(12)}${index}.txt`,
    );
    for (const path of paths) await edit(worktreePath, path, "one\n");
    await git(worktreePath, "add", ".");
    await git(worktreePath, "commit", "-qm", "many files");
    for (const path of paths) await edit(worktreePath, path, "two\n");
    let longest = 0;

    await save(worktreePath, "unstaged", paths, {
      git: {
        ...runner,
        run: (command) => {
          longest = Math.max(longest, command.arguments.join(" ").length);
          return runner.run(command);
        },
      },
    });

    expect(longest).toBeLessThan(32_000);
    await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe("");
    await expect(
      git(worktreePath, "stash", "show", "--name-only"),
    ).resolves.toBe([...paths].sort().join("\n"));
  });

  it("stashes a file marked with git add --intent-to-add so that it pops back", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "new.txt", "new\n");
    await git(worktreePath, "add", "--intent-to-add", "new.txt");

    await save(worktreePath, "unstaged", ["new.txt"]);

    await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe("");
    await git(worktreePath, "stash", "pop", "--quiet");
    await expect(readFile(join(worktreePath, "new.txt"), "utf8")).resolves.toBe(
      "new\n",
    );
  });

  it("refuses to stash a deleted file over the folder that replaced it", async () => {
    const worktreePath = await fixture();
    await rm(join(worktreePath, "a.txt"));
    await mkdir(join(worktreePath, "a.txt"));
    await edit(worktreePath, "a.txt/inside.txt", "only copy\n");

    await expect(
      save(worktreePath, "unstaged", ["a.txt"]),
    ).rejects.toMatchObject({ reason: "Conflict" });

    await expect(names(worktreePath)).resolves.toEqual([]);
    await expect(
      readFile(join(worktreePath, "a.txt", "inside.txt"), "utf8"),
    ).resolves.toBe("only copy\n");
  });

  it.each([
    { kind: "deletion", paths: ["a.txt"], change: ["rm", "--quiet", "a.txt"] },
    {
      kind: "rename",
      paths: ["moved.txt"],
      change: ["mv", "a.txt", "moved.txt"],
    },
  ])(
    "refuses to stash a staged $kind over an ignored file at the original path",
    async ({ paths, change }) => {
      const worktreePath = await fixture();
      await git(worktreePath, ...change);
      await edit(worktreePath, ".git/info/exclude", "a.txt\n");
      await edit(worktreePath, "a.txt", "only copy\n");

      await expect(save(worktreePath, "staged", paths)).rejects.toMatchObject({
        reason: "Conflict",
        detail: expect.stringContaining("a.txt"),
      });

      await expect(names(worktreePath)).resolves.toEqual([]);
      await expect(readFile(join(worktreePath, "a.txt"), "utf8")).resolves.toBe(
        "only copy\n",
      );
    },
  );

  it("refuses to stash only a nested repository", async () => {
    const worktreePath = await fixture();
    await createRepository(join(worktreePath, "nested"), {
      commits: ["nested"],
    });

    await expect(
      save(worktreePath, "unstaged", ["nested/"]),
    ).rejects.toMatchObject({ reason: "Unsupported" });

    await expect(names(worktreePath)).resolves.toEqual([]);
  });

  it("keeps the stash when the discard fails after removing files", async () => {
    const worktreePath = await fixture();
    await edit(worktreePath, "a.txt", lines("one", "two stashed", "three"));
    await edit(worktreePath, "notes.md", "notes\n");
    await expect(
      save(worktreePath, "unstaged", ["a.txt", "notes.md"], {
        git: interruptGit("restore", false)(runner),
      }),
    ).rejects.toMatchObject({ _tag: "GitFailed" });
    await expect(names(worktreePath)).resolves.toEqual(["WIP on main"]);
    await git(worktreePath, "checkout", "--", "a.txt");
    await git(worktreePath, "stash", "pop", "--quiet");
    await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe(
      ["M a.txt", "?? notes.md"].join("\n"),
    );
  });

  it("keeps a stash that receives the edits it already holds", async () => {
    const worktreePath = await fixture();
    const date = "2026-01-01T00:00:00Z";
    const sameSecond: GitCommandRunner = {
      ...runner,
      run: (command) =>
        runner.run({
          ...command,
          environment: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        }),
    };
    await edit(worktreePath, "a.txt", "stashed\n");
    const { oid } = await save(worktreePath, "unstaged", ["a.txt"], {
      git: sameSecond,
    });
    await edit(worktreePath, "a.txt", "stashed\n");

    await save(worktreePath, "unstaged", ["a.txt"], {
      into: oid,
      git: sameSecond,
    });

    await expect(git(worktreePath, "show", "refs/stash:a.txt")).resolves.toBe(
      "stashed",
    );
  });

  it.each([
    { kind: "tracked", path: "a.txt", status: "M a.txt" },
    { kind: "untracked", path: "notes.md", status: "?? notes.md" },
  ])(
    "refuses $kind changes that overlap the target stash and leaves everything in place",
    async ({ path, status }) => {
      const worktreePath = await fixture();
      await edit(worktreePath, path, lines("one", "two stashed", "three"));
      await git(worktreePath, "stash", "push", "-u", "-m", "Target");
      const target = await stashOid(worktreePath, "Target");
      await edit(worktreePath, path, lines("one", "two again", "three"));

      await expect(
        save(worktreePath, "unstaged", [path], { into: target }),
      ).rejects.toMatchObject({
        _tag: "StashRejected",
        reason: "DoesNotFit",
      });
      await expect(names(worktreePath)).resolves.toEqual(["Target"]);
      await expect(git(worktreePath, "status", "--porcelain")).resolves.toBe(
        status,
      );
    },
  );
});

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "rebase stashes ")));
  directories.push(root);
  const worktreePath = join(root, "repository");
  await createRepository(worktreePath, { commits: [] });
  await git(worktreePath, "config", "user.name", "Stash author");
  await git(worktreePath, "config", "user.email", "stash@example.test");
  await edit(worktreePath, "a.txt", lines("one", "two", "three"));
  await edit(worktreePath, "b.txt", "b\n");
  await git(worktreePath, "add", ".");
  await git(worktreePath, "commit", "-qm", "initial");
  return worktreePath;
}

function edit(worktreePath: string, path: string, content: string) {
  return writeFile(join(worktreePath, path), content);
}

async function save(
  worktreePath: string,
  section: StashSection,
  paths: readonly string[],
  {
    into = null,
    name,
    git = runner,
  }: {
    readonly into?: string | null;
    readonly name?: string;
    readonly git?: GitCommandRunner;
  } = {},
) {
  const { revision } = await readRepositoryChanges(
    { repositoryId, worktreePath, amend: false },
    runner,
  );
  return saveStash(git, createGitLfs(runner), {
    repositoryId,
    worktreePath,
    revision,
    into,
    section,
    paths,
    ...(name === undefined ? {} : { name }),
  });
}

async function stageElsewhere(worktreePath: string) {
  await edit(worktreePath, "later.txt", "later\n");
  await git(worktreePath, "add", "later.txt");
}

async function names(worktreePath: string) {
  const { stashes } = await listStashes(runner, worktreePath);
  return stashes.map((stash) => stash.name);
}

async function stashOid(worktreePath: string, name: string) {
  const { stashes } = await listStashes(runner, worktreePath);
  return stashes.find((stash) => stash.name === name)?.oid ?? "";
}

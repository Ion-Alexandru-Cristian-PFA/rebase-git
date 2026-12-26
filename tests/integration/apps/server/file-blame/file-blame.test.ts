import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { FileBlameApi } from "#contracts/file-blame/file-blame.contract.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

describe("file blame", () => {
  it("maps working lines to the commits that last changed them and their lines there", async () => {
    const path = await temporaryRepository();
    const file = join(path, "notes ü.txt");
    await writeFile(file, "one\ntwo\nthree\n");
    await commitAll(path, "Add notes");
    await writeFile(file, "zero\none\n  two\nthree\n");
    await commitAll(path, "Prepend zero");
    await writeFile(file, "zero\none\n  two\nthree!\n");
    await commitAll(path, "Change three");
    await writeFile(file, "zero\none\n  two\nthree?\n");
    const [added, prepended, head] = (
      await git(path, "rev-parse", "HEAD~2", "HEAD~1", "HEAD")
    ).split("\n");
    const blame = await blameClient(path);
    const name = "notes ü.txt";

    const working = await blame.read(name, null);
    const traced = await blame.trace(name, head ?? "");
    const before = await blame.read(name, added ?? null);
    const tracedBefore = await blame.trace(name, added ?? "");

    expect(working).toEqual({
      _tag: "Blamed",
      text: "zero\none\n  two\nthree?",
      ranges: [
        { start: 1, count: 3, oid: head, originalLine: 1 },
        { start: 4, count: 1, oid: null, originalLine: 4 },
      ],
      commits: [],
      untraced: [{ oid: head, path: name }],
    });
    expect(traced.ranges).toEqual([
      { start: 1, count: 1, oid: prepended, originalLine: 1 },
      { start: 2, count: 2, oid: added, originalLine: 1 },
      { start: 4, count: 1, oid: head, originalLine: 4 },
    ]);
    expect(
      traced.commits.find((commit) => commit.oid === prepended),
    ).toMatchObject({
      subject: "Prepend zero",
      path: name,
      previous: { oid: added, path: name },
    });
    expect(before).toMatchObject({
      text: "one\ntwo\nthree",
      ranges: [{ start: 1, count: 3, oid: added, originalLine: 1 }],
      untraced: [{ oid: added, path: name }],
    });
    expect(tracedBefore).toMatchObject({
      ranges: [{ start: 1, count: 3, oid: added, originalLine: 1 }],
      commits: [{ oid: added, previous: null }],
    });
  });

  it("names the lines a merge in progress brings in and follows a staged rename", async () => {
    const path = await temporaryRepository();
    await writeFile(join(path, "old.txt"), "1\n2\n3\n4\n5\n6\n7\n8\n");
    await commitAll(path, "Add numbers");
    await git(path, "switch", "-c", "side");
    await writeFile(join(path, "old.txt"), "1\n2\n3\n4\n5\n6\n7\neight\n");
    await commitAll(path, "Spell eight");
    const side = await git(path, "rev-parse", "HEAD");
    await git(path, "switch", "-");
    await writeFile(join(path, "old.txt"), "one\n2\n3\n4\n5\n6\n7\n8\n");
    await commitAll(path, "Spell one");
    const head = await git(path, "rev-parse", "HEAD");
    await git(path, "merge", "--no-commit", "side");
    const blame = await blameClient(path);

    const merging = await blame.read("old.txt", null);
    await git(path, "merge", "--abort");
    await git(path, "mv", "old.txt", "new.txt");
    const renamed = await blame.read("new.txt", null);

    expect(merging).toMatchObject({
      ranges: [
        { start: 1, count: 7, oid: head },
        { start: 8, count: 1, oid: side },
      ],
      commits: [{ oid: side, subject: "Spell eight" }],
      untraced: [{ oid: head, path: "old.txt" }],
    });
    expect(renamed).toMatchObject({
      ranges: [{ start: 1, count: 8, oid: head }],
      untraced: [{ oid: head, path: "old.txt" }],
    });
  });

  it.skipIf(process.platform === "win32")(
    "reads names Git quotes and lines that end in CRLF",
    async () => {
      const path = await temporaryRepository();
      const name = 'say "hi" \\ ţ.txt';
      await writeFile(join(path, name), "one\r\ntwo\r\n");
      await commitAll(path, "Add greeting");
      await writeFile(join(path, name), "one\r\nthree\r\n");
      await commitAll(path, "Change greeting");
      const [added, head] = (
        await git(path, "rev-parse", "HEAD~1", "HEAD")
      ).split("\n");
      const blame = await blameClient(path);

      const working = await blame.read(name, null);
      const committed = await blame.read(name, head ?? null);
      const traced = await blame.trace(name, head ?? "");

      expect(working).toMatchObject({
        text: "one\nthree",
        untraced: [{ oid: head, path: name }],
      });
      expect(committed).toMatchObject({ text: "one\nthree" });
      expect(traced).toMatchObject({
        commits: [
          { path: name, previous: null },
          { path: name, previous: { oid: added, path: name } },
        ],
      });
    },
  );

  it("rejects large and binary files without running blame", async () => {
    const path = await temporaryRepository();
    await writeFile(join(path, "large.txt"), "a".repeat(1_000_001));
    await writeFile(join(path, "image.bin"), Buffer.from([1, 2, 0, 3]));
    await commitAll(path, "Add large and binary files");
    const head = await git(path, "rev-parse", "HEAD");
    const blame = await blameClient(path);

    const results = await Promise.all([
      blame.read("large.txt", null),
      blame.read("large.txt", head),
      blame.read("image.bin", null),
      blame.read("image.bin", head),
    ]);

    expect(results).toEqual([
      { _tag: "Unblamable", reason: "large" },
      { _tag: "Unblamable", reason: "large" },
      { _tag: "Unblamable", reason: "binary" },
      { _tag: "Unblamable", reason: "binary" },
    ]);
    expect(blame.commands).not.toContain("blame");
  });
});

async function commitAll(path: string, message: string) {
  await git(path, "add", "-A");
  await git(path, "commit", "-m", message);
}

async function blameClient(path: string) {
  const commands: string[] = [];
  const environment = await openTestEnvironment({
    git: (runner) => ({
      ...runner,
      run: (command) => {
        commands.push(command.arguments[0] ?? "");
        return runner.run(command);
      },
    }),
  });
  const repositoryId = (await environment.remember(path)).id;
  const routes = environment.routes(FileBlameApi);
  return {
    commands,
    read: (file: string, revision: string | null) =>
      routes.read({ repositoryId, worktreePath: path, path: file, revision }),
    trace: (file: string, oid: string) =>
      routes.trace({
        repositoryId,
        worktreePath: path,
        path: file,
        oid,
        start: 1,
      }),
  };
}

async function temporaryRepository() {
  const directory = await realpath(
    await mkdtemp(join(tmpdir(), "rebase file blame ")),
  );
  onTestFinished(() => removeTemporaryDirectory(directory));
  const path = join(directory, "repository");
  await createRepository(path);
  return path;
}

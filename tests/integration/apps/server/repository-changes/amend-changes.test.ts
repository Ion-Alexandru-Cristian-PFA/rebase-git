import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  amendFixture,
  changesFixture,
  committed,
  numbered,
} from "#tests-support/working-changes.ts";

describe("taking changes out of the last commit through Git", () => {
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
    const f = await changesFixture();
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
    const f = await changesFixture();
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
    const f = await changesFixture();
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
});

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { RepositoryConflictsApi } from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import {
  createConflictedRebase,
  createDivergedRepository,
  createRepository,
  git,
  startConflict,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

async function fixture(
  create: (parent: string) => Promise<string> = createConflictedRebase,
) {
  const environment = await openTestEnvironment();
  const directory = await create(environment.home);
  const repositoryId = (await environment.remember(directory)).id;
  const service = environment.routes(RepositoryConflictsApi);
  const scope = { repositoryId, worktreePath: directory };
  const list = () => service.list(scope);
  const file = async (path: string) => {
    const found = (await list()).files.find((entry) => entry.path === path);
    if (found === undefined) throw new Error(`${path} is not in conflict.`);
    return found;
  };
  return {
    directory,
    service,
    scope,
    list,
    file,
    document: (path: string) => service.document({ ...scope, path }),
    choose: async (path: string, choice: "current" | "incoming" | "delete") =>
      service.choose({
        ...scope,
        path,
        choice,
        revision: (await file(path)).revision,
      }),
    content: (path: string) => readFile(join(directory, path), "utf8"),
    unmerged: (path: string) =>
      git(directory, "ls-files", "--unmerged", "--", path),
  };
}

describe("repository conflicts", () => {
  it("lists every conflict of a paused rebase with the sides Git recorded", async () => {
    const f = await fixture();

    const list = await f.list();

    expect(list.sides).toMatchObject({
      current: { ref: null, subject: "current change" },
      incoming: { ref: "topic", subject: "incoming change" },
      base: { ref: null, subject: "base" },
    });
    expect(
      list.files.map(({ path, kind, choices, openRegions }) => ({
        path,
        kind,
        choices,
        openRegions,
      })),
    ).toEqual([
      {
        path: "added.txt",
        kind: "both-added",
        choices: ["current", "incoming"],
        openRegions: 1,
      },
      {
        path: "image.bin",
        kind: "both-modified",
        choices: ["current", "incoming"],
        openRegions: 0,
      },
      {
        path: "moved-here.txt",
        kind: "added-in-current",
        choices: ["current"],
        openRegions: 0,
      },
      {
        path: "moved-there.txt",
        kind: "added-in-incoming",
        choices: ["incoming"],
        openRegions: 0,
      },
      {
        path: "moved.txt",
        kind: "both-deleted",
        choices: ["delete"],
        openRegions: 0,
      },
      {
        path: "new-name.txt",
        kind: "both-modified",
        choices: ["current", "incoming"],
        openRegions: 1,
      },
      {
        path: "removed-here.txt",
        kind: "deleted-in-current",
        choices: ["incoming", "delete"],
        openRegions: 0,
      },
      {
        path: "removed-there.txt",
        kind: "deleted-in-incoming",
        choices: ["current", "delete"],
        openRegions: 0,
      },
      {
        path: "two.txt",
        kind: "both-modified",
        choices: ["current", "incoming"],
        openRegions: 2,
      },
    ]);
    expect(
      list.files.find((file) => file.path === "image.bin")?.stages,
    ).toEqual([
      { side: "base", binary: true, bytes: 11 },
      { side: "current", binary: true, bytes: 14 },
      { side: "incoming", binary: true, bytes: 15 },
    ]);
  });

  it("labels a merge with the branch Git recorded and the merge base", async () => {
    const f = await fixture(async (parent) => {
      const { directory, git } = await createDivergedRepository(parent);
      await startConflict(git, "merge");
      return directory;
    });

    const list = await f.list();

    expect(list.sides).toMatchObject({
      current: { ref: "main", subject: "main" },
      incoming: { ref: "topic", subject: "topic" },
      base: { ref: null, subject: "base" },
    });
  });

  it("reads only the conflict blocks of a working file, however large", async () => {
    const f = await fixture();
    const original = await f.content("two.txt");
    const fillerLines = 300_000;
    const filler = "unchanged line\n".repeat(fillerLines);
    await writeFile(join(f.directory, "two.txt"), `${filler}${original}`);

    const document = await f.document("two.txt");
    const added = await f.document("added.txt");

    expect(await f.file("two.txt")).toEqual(document.file);
    expect(document.file.openRegions).toBe(2);
    expect(document.excerpts.map(({ line }) => line)).toEqual([
      fillerLines - 1,
    ]);
    expect(document.excerpts[0]?.text).toBe(
      `unchanged line\nunchanged line\n${original}`,
    );
    expect(added.excerpts.map(({ text }) => text).join("")).toBe(
      await f.content("added.txt"),
    );
    expect(added.file.kind).toBe("both-added");
    await writeFile(
      join(f.directory, "two.txt"),
      original.replace("B incoming\n", "incoming line\n".repeat(80_000)),
    );
    await expect(f.document("two.txt")).rejects.toMatchObject({
      reason: "TooLarge",
    });
  });

  it("shows only the edited lines of a large file once its last conflict is resolved", async () => {
    const f = await fixture();
    const filler = "unchanged line\n".repeat(80_000);
    const path = "two.txt";
    await writeFile(
      join(f.directory, path),
      `${filler}<<<<<<< ours\nours\n=======\ntheirs\n>>>>>>> theirs\nend\n`,
    );
    const { file } = await f.document(path);

    const edited = await f.service.edit({
      ...f.scope,
      path,
      revision: file.revision,
      line: 80_001,
      count: 5,
      text: "theirs\n",
    });

    expect(edited.file.openRegions).toBe(0);
    expect(edited.excerpts).toEqual([
      {
        line: 79_998,
        text: `${"unchanged line\n".repeat(3)}theirs\nend\n`,
      },
    ]);
    await expect(f.document(path)).rejects.toMatchObject({
      reason: "TooLarge",
      detail:
        "This file is too large to show here. Check it in your editor, then mark it resolved.",
    });
  });

  it("replaces lines of the working file without staging it and rejects a stale revision", async () => {
    const f = await fixture();
    const loaded = await f.document("two.txt");
    const edit = (revision: string) =>
      f.service.edit({
        ...f.scope,
        path: "two.txt",
        revision,
        line: 2,
        count: 7,
        text: "B merged\n",
      });

    const saved = await edit(loaded.file.revision);

    const edited = await f.content("two.txt");
    expect(edited).toMatch(/^a\nB merged\nc\n/);
    expect(saved.file.openRegions).toBe(1);
    expect((await f.unmerged("two.txt")).split("\n")).toHaveLength(3);
    await expect(edit(loaded.file.revision)).rejects.toMatchObject({
      reason: "Stale",
    });
    await expect(
      f.service.choose({
        ...f.scope,
        path: "two.txt",
        revision: loaded.file.revision,
        choice: "incoming",
      }),
    ).rejects.toMatchObject({ reason: "Stale" });
    expect(await f.content("two.txt")).toBe(edited);
  });

  it("stages a file with markers only when asked to", async () => {
    const f = await fixture();
    const stage = async (allowMarkers: boolean) =>
      f.service.stage({
        ...f.scope,
        path: "two.txt",
        revision: (await f.file("two.txt")).revision,
        allowMarkers,
      });

    await expect(stage(false)).rejects.toMatchObject({
      reason: "Markers",
      detail: expect.stringContaining("2 conflict blocks"),
    });
    const list = await stage(true);

    expect(list.files.map((file) => file.path)).not.toContain("two.txt");
    expect(await f.unmerged("two.txt")).toBe("");
    await expect(f.document("two.txt")).rejects.toMatchObject({
      reason: "Missing",
    });
  });

  it("shows the whole text of a file whose conflicts were resolved outside the app", async () => {
    const f = await fixture();
    await writeFile(join(f.directory, "two.txt"), "my own text\n");

    await expect(f.document("two.txt")).resolves.toMatchObject({
      file: { openRegions: 0 },
      excerpts: [{ line: 1, text: "my own text\n" }],
    });
  });

  it("takes one side of a file", async () => {
    const f = await fixture();

    await f.choose("new-name.txt", "incoming");
    const chosen = await f.choose("two.txt", "current");

    expect(await f.content("two.txt")).toBe(
      "a\nB current\nc\nd\ne\nf\nG current\nh\n",
    );
    expect(await f.content("new-name.txt")).toMatch(/^line 0 incoming\n/);
    expect(chosen.files.map((file) => file.path)).not.toContain("two.txt");
    expect(chosen.files.map((file) => file.path)).not.toContain("new-name.txt");
    expect(await f.unmerged("two.txt")).toBe("");
  });

  it.each(["current", "incoming"] as const)(
    "records the %s commit of a submodule whatever its folder has checked out",
    async (choice) => {
      const commits = { base: "", current: "", incoming: "" };
      const f = await fixture(async (parent) => {
        const { directory, git: run } = await createDivergedRepository(parent);
        const submodule = join(directory, "sub");
        await createRepository(submodule, {
          commits: ["incoming", "current", "base", "checked out"],
        });
        [commits.base = "", commits.current = "", commits.incoming = ""] = (
          await git(submodule, "rev-parse", "HEAD~1", "HEAD~2", "HEAD~3")
        ).split("\n");
        const record = async (side: keyof typeof commits) => {
          const entry = `160000,${commits[side]},sub`;
          await run("update-index", "--add", "--cacheinfo", entry);
          await run("commit", "-m", side);
        };
        await record("base");
        await run("switch", "-C", "topic");
        await record("incoming");
        await run("switch", "main");
        await record("current");
        await startConflict(run, "merge");
        return directory;
      });

      await f.choose("sub", choice);

      expect(await git(f.directory, "ls-files", "--stage", "sub")).toBe(
        `160000 ${commits[choice]} 0\tsub`,
      );
    },
  );

  it("deletes or keeps a file removed on one side", async () => {
    const f = await fixture();

    await expect(f.choose("removed-here.txt", "current")).rejects.toMatchObject(
      { reason: "Unsupported" },
    );
    await expect(f.document("image.bin")).rejects.toMatchObject({
      reason: "Unsupported",
    });
    await f.choose("removed-here.txt", "delete");
    await f.choose("removed-there.txt", "current");
    await f.choose("image.bin", "incoming");
    await f.choose("moved.txt", "delete");
    await f.choose("moved-there.txt", "incoming");

    await expect(f.content("removed-here.txt")).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await git(f.directory, "ls-files", "--", "removed-here.txt")).toBe(
      "",
    );
    expect(await f.content("removed-there.txt")).toBe("kept by current\n");
    expect(await f.unmerged("removed-there.txt")).toBe("");
    expect(await f.content("image.bin")).toBe("incoming\0binary");
    expect(await f.unmerged("image.bin")).toBe("");
    expect(await git(f.directory, "ls-files", "moved*.txt")).toBe(
      "moved-here.txt\nmoved-there.txt",
    );
    expect((await f.list()).files.map((file) => file.path)).toEqual([
      "added.txt",
      "moved-here.txt",
      "new-name.txt",
      "two.txt",
    ]);
  });
});

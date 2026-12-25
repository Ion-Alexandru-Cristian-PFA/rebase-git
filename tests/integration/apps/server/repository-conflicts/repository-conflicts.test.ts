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
        files: [{ path, revision: (await file(path)).revision }],
        choice,
      }),
    content: (path: string) => readFile(join(directory, path), "utf8"),
    unmerged: (path: string) =>
      git(directory, "ls-files", "--unmerged", "--", path),
  };
}

describe("repository conflicts", () => {
  it("lists every conflict of a paused rebase", async () => {
    const f = await fixture();

    const list = await f.list();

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

  const branch = (name: string, replayed = 0) => ({
    _tag: "Branch",
    name,
    replayed,
  });
  const commit = (subject: string) => ({ _tag: "Commit", subject });

  it.each([
    {
      operation: "a merge",
      steps: [["merge", "topic"]],
      current: { side: branch("main"), text: "main\n" },
      incoming: { side: branch("topic"), text: "topic\n" },
    },
    {
      operation: "a merge of the branch with the same name on a remote",
      steps: [
        ["update-ref", "refs/remotes/origin/main", "topic"],
        ["branch", "-D", "topic"],
        ["merge", "-m", "Merge branch 'main' of ../shop", "origin/main"],
      ],
      current: { side: branch("main"), text: "main\n" },
      incoming: { side: branch("origin/main"), text: "topic\n" },
    },
    {
      operation: "a squash",
      steps: [["merge", "--squash", "topic"]],
      current: { side: branch("main"), text: "main\n" },
      incoming: { side: branch("topic"), text: "topic\n" },
    },
    {
      operation: "a rebase",
      steps: [
        ["switch", "topic"],
        ["rebase", "main"],
      ],
      current: { side: branch("main"), text: "main\n" },
      incoming: { side: commit("topic"), text: "topic\n" },
    },
    {
      operation: "a rebase that already replayed a commit",
      steps: [
        ["switch", "-c", "work", "topic~1"],
        ["commit", "--allow-empty", "-m", "first"],
        ["cherry-pick", "topic"],
        ["rebase", "main"],
      ],
      current: { side: branch("main", 1), text: "main\n" },
      incoming: { side: commit("topic"), text: "topic\n" },
    },
    {
      operation: "a commit dropped from its own branch",
      steps: [
        ["cherry-pick", "-Xtheirs", "topic"],
        ["rebase", "--onto", "HEAD~2", "HEAD~1"],
      ],
      current: { side: commit("base"), text: "base\n" },
      incoming: { side: commit("topic"), text: "topic\n" },
    },
    {
      operation: "a cherry-pick",
      steps: [["cherry-pick", "topic"]],
      current: { side: branch("main"), text: "main\n" },
      incoming: { side: commit("topic"), text: "topic\n" },
    },
    {
      operation: "a revert",
      steps: [
        ["cherry-pick", "-Xtheirs", "topic"],
        ["revert", "--no-edit", "HEAD~1"],
      ],
      current: { side: branch("main"), text: "topic\n" },
      incoming: { side: { _tag: "Revert", subject: "main" }, text: "base\n" },
    },
    {
      operation: "an applied stash",
      steps: [
        ["checkout", "topic", "--", "file.txt"],
        ["stash", "push"],
        ["revert", "--no-edit", "HEAD"],
        ["stash", "apply"],
      ],
      current: { side: branch("main"), text: "base\n" },
      incoming: { side: { _tag: "Stash" }, text: "topic\n" },
    },
    {
      operation: "changes Git keeps no source of",
      steps: [["cherry-pick", "--no-commit", "topic"]],
      current: { side: branch("main"), text: "main\n" },
      incoming: { side: { _tag: "Unknown" }, text: "topic\n" },
    },
  ])(
    "names both sides of $operation by the text they hold",
    async ({ steps, current, incoming }) => {
      const f = await fixture(async (parent) => {
        const { directory, git: run } = await createDivergedRepository(parent);
        for (const step of steps.slice(0, -1)) await run(...step);
        await expect(run(...(steps.at(-1) ?? []))).rejects.toThrow();
        return directory;
      });

      const { sides, files } = await f.list();

      expect(files.map(({ path }) => path)).toEqual(["file.txt"]);
      expect(sides).toMatchObject({
        current: current.side,
        incoming: incoming.side,
      });
      const text = (stage: number) =>
        git(f.directory, "show", `:${stage}:file.txt`);
      expect([`${await text(2)}\n`, `${await text(3)}\n`]).toEqual([
        current.text,
        incoming.text,
      ]);
    },
  );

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
        files: [{ path: "two.txt", revision: loaded.file.revision }],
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

  it("takes one side of several files, or of none when one of them changed", async () => {
    const f = await fixture();
    const files = await Promise.all(
      ["two.txt", "image.bin"].map(async (path) => ({
        path,
        revision: (await f.file(path)).revision,
      })),
    );
    const paths = async () => (await f.list()).files.map(({ path }) => path);
    const before = await paths();

    await expect(
      f.service.choose({
        ...f.scope,
        files: files.map((file, index) =>
          index === 0 ? file : { ...file, revision: "older" },
        ),
        choice: "incoming",
      }),
    ).rejects.toMatchObject({ reason: "Stale" });
    expect(await paths()).toEqual(before);

    await f.service.choose({ ...f.scope, files, choice: "incoming" });
    expect(await paths()).toEqual(
      before.filter((path) => !files.some((file) => file.path === path)),
    );
  });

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

  it.each([
    { path: "two.txt", choice: "current" },
    { path: "image.bin", choice: "incoming" },
    { path: "removed-here.txt", choice: "delete" },
    { path: "removed-there.txt", choice: "delete" },
  ] as const)(
    "brings back the conflict in $path after $choice was chosen",
    async ({ path, choice }) => {
      const f = await fixture();
      const before = await f.file(path);
      const unmerged = await f.unmerged(path);
      const { resolved } = await f.choose(path, choice);
      const revision = resolved.find((file) => file.path === path)?.revision;
      if (revision === undefined) throw new Error(`${path} is not resolved.`);

      const list = await f.service.restore({ ...f.scope, path, revision });

      expect(list.files.find((file) => file.path === path)).toMatchObject({
        kind: before.kind,
        openRegions: before.openRegions,
      });
      expect(list.resolved).toEqual([]);
      expect(await f.unmerged(path)).toBe(unmerged);
    },
  );

  it("does not restore a conflict over edits made after it was resolved", async () => {
    const f = await fixture();
    const path = "two.txt";
    const { resolved } = await f.choose(path, "current");
    await writeFile(join(f.directory, path), "my own text\n");

    await expect(
      f.service.restore({
        ...f.scope,
        path,
        revision: resolved[0]?.revision ?? "",
      }),
    ).rejects.toMatchObject({ reason: "Stale" });
    expect(await f.content(path)).toBe("my own text\n");
  });

  it.each([
    { choice: "current", kept: ["moved-here.txt"] },
    { choice: "incoming", kept: ["moved-there.txt"] },
    { choice: "both", kept: ["moved-here.txt", "moved-there.txt"] },
  ] as const)(
    "resolves a file renamed on both sides with $choice and restores it",
    async ({ choice, kept }) => {
      const f = await fixture();
      const { renames } = await f.list();
      expect(renames).toEqual([
        {
          from: "moved.txt",
          current: "moved-here.txt",
          incoming: "moved-there.txt",
          revision: expect.any(String),
        },
      ]);
      const path = "moved.txt";
      const revision = renames[0]?.revision ?? "";

      const chosen = await f.service.chooseRename({
        ...f.scope,
        path,
        revision,
        choice,
      });

      expect(chosen.renames).toEqual([]);
      expect(await git(f.directory, "ls-files", "--stage", "moved*")).toBe(
        (
          await Promise.all(
            kept.map(
              async (name) =>
                `100644 ${await git(f.directory, "hash-object", name)} 0\t${name}`,
            ),
          )
        ).join("\n"),
      );
      const restored = await f.service.restore({
        ...f.scope,
        path,
        revision: chosen.resolved[0]?.revision ?? "",
      });
      expect(restored.renames).toMatchObject([
        { from: path, current: "moved-here.txt", incoming: "moved-there.txt" },
      ]);
      expect(await f.content("moved-there.txt")).toBe(
        await f.content("moved-here.txt"),
      );
    },
  );

  it.each([
    { kind: "a revert", command: ["revert", "HEAD~1"] },
    {
      kind: "a cherry-pick that only stages",
      command: ["cherry-pick", "--no-commit", "topic~1", "topic"],
    },
  ])("groups a file renamed on both sides of $kind", async ({ command }) => {
    const f = await fixture(async (parent) => {
      const { directory, git: run } = await createDivergedRepository(parent);
      const move = async (from: string, to: string) => {
        await run("mv", from, to);
        await run("commit", "-m", to);
      };
      const lines = Array.from({ length: 20 }, (_, line) => `line ${line}\n`);
      await writeFile(join(directory, "theirs.txt"), lines.join(""));
      await run("add", "--all");
      await run("commit", "-m", "Add");
      if (command[0] === "revert") {
        await move("theirs.txt", "old.txt");
        await move("old.txt", "ours.txt");
      } else {
        await move("theirs.txt", "old.txt");
        await run("switch", "-C", "topic");
        await run("commit", "--allow-empty", "-m", "Empty");
        await move("old.txt", "theirs.txt");
        await run("switch", "main");
        await move("old.txt", "ours.txt");
      }
      await expect(run(...command)).rejects.toThrow();
      return directory;
    });

    expect((await f.list()).renames).toMatchObject([
      { from: "old.txt", current: "ours.txt", incoming: "theirs.txt" },
    ]);
  });

  it("keeps a renamed file in conflict when both sides also changed the same line", async () => {
    const f = await fixture(async (parent) => {
      const { directory, git: run } = await createDivergedRepository(parent);
      const lines = Array.from({ length: 20 }, (_, line) => `line ${line}\n`);
      const save = async (path: string, first: string) => {
        await writeFile(
          join(directory, path),
          [first, ...lines.slice(1)].join(""),
        );
        await run("add", "--all");
        await run("commit", "-m", path);
      };
      await save("old.txt", "base\n");
      await run("switch", "-C", "topic");
      await run("mv", "old.txt", "theirs.txt");
      await save("theirs.txt", "incoming\n");
      await run("switch", "main");
      await run("mv", "old.txt", "ours.txt");
      await save("ours.txt", "current\n");
      await startConflict(run, "merge");
      return directory;
    });
    const { renames } = await f.list();

    const list = await f.service.chooseRename({
      ...f.scope,
      path: "old.txt",
      revision: renames[0]?.revision ?? "",
      choice: "current",
    });

    expect(list.files).toMatchObject([
      { path: "ours.txt", kind: "both-modified", openRegions: 1 },
    ]);
    expect(await f.content("ours.txt")).toMatch(
      /^<<<<<<< .*\ncurrent\n=======\nincoming\n>>>>>>> .*\nline 1\n/,
    );
    await expect(f.content("theirs.txt")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("sends each version of a conflicted image", async () => {
    const images = { base: "\0base", current: "\0ours", incoming: "\0theirs" };
    const f = await fixture(async (parent) => {
      const { directory, git: run } = await createDivergedRepository(parent);
      const save = async (content: string) => {
        await writeFile(join(directory, "logo.png"), content);
        await run("add", "logo.png");
        await run("commit", "-m", "logo");
      };
      await save(images.base);
      await run("switch", "-C", "topic");
      await save(images.incoming);
      await run("switch", "main");
      await save(images.current);
      await startConflict(run, "merge");
      return directory;
    });

    await expect(
      f.service.images({ ...f.scope, path: "logo.png" }),
    ).resolves.toEqual({
      mime: "image/png",
      sides: (["base", "current", "incoming"] as const).map((side) => ({
        side,
        content: Buffer.from(images[side]).toString("base64"),
      })),
    });
  });
});

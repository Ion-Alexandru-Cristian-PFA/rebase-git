import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import {
  FileHistoryApi,
  type FileRevision,
} from "#contracts/file-history/file-history.contract.ts";
import {
  commit,
  createRepository,
  fastImport,
  files,
  git,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

const lines = (count: number, last: string) =>
  `${Array.from({ length: count }, (_, index) => `line ${index}`).join("\n")}\n${last}\n`;

describe("file history", () => {
  it("follows a rename back to the first commit and pages through it", async () => {
    const path = await temporaryRepository();
    await writeFile(join(path, "old name.txt"), lines(20, "first"));
    await commitAll(path, "add");
    await writeFile(join(path, "old name.txt"), lines(20, "second"));
    await commitAll(path, "edit");
    await mkdir(join(path, "moved"));
    await git(path, "mv", "old name.txt", "moved/new name.txt");
    await commitAll(path, "rename");
    await rm(join(path, "moved", "new name.txt"));
    await commitAll(path, "delete");
    const history = await historyClient(path);

    const all = await history.read("moved/new name.txt", 0, 100);
    const first = await history.read("moved/new name.txt", 0, 2);
    const last = await history.read("moved/new name.txt", 2, 2);
    const pinned = await history.read(
      "moved/new name.txt",
      0,
      100,
      await git(path, "rev-parse", "HEAD~1"),
    );

    expect(all.complete).toBe(true);
    expect(
      all.entries.map(({ subject, status, path, previousPath, lines }) => ({
        subject,
        status,
        path,
        previousPath,
        lines,
      })),
    ).toEqual([
      {
        subject: "delete",
        status: "D",
        path: "moved/new name.txt",
        previousPath: null,
        lines: { added: 0, removed: 21 },
      },
      {
        subject: "rename",
        status: "R",
        path: "moved/new name.txt",
        previousPath: "old name.txt",
        lines: { added: 0, removed: 0 },
      },
      {
        subject: "edit",
        status: "M",
        path: "old name.txt",
        previousPath: null,
        lines: { added: 1, removed: 1 },
      },
      {
        subject: "add",
        status: "A",
        path: "old name.txt",
        previousPath: null,
        lines: { added: 21, removed: 0 },
      },
    ]);
    expect(all.entries.at(-1)?.parentOid).toBe(
      await git(path, "rev-parse", "HEAD~4"),
    );
    expect(first).toEqual({
      entries: all.entries.slice(0, 2),
      start: null,
      root: null,
      complete: false,
    });
    expect(last).toEqual({
      entries: all.entries.slice(2),
      start: null,
      root: null,
      complete: true,
    });
    expect(pinned).toEqual({
      entries: all.entries.slice(1),
      start: null,
      root: null,
      complete: true,
    });
    expect(
      await history.read("moved/new name.txt", 0, 100, "0".repeat(40)),
    ).toEqual({ entries: [], start: null, root: null, complete: true });
  });

  it("reads down to the commit it is opened from, or the newest older one that changed the file, also outside HEAD", async () => {
    const path = await temporaryRepository();
    const change = (ref: string, file: string, message: string) =>
      commit(ref, message, undefined, files({ [file]: message }));
    await fastImport(
      path,
      commit("refs/heads/work", "a1", null, files({ "a.txt": "a1" })) +
        change("refs/heads/work", "a.txt", "a2") +
        change("refs/heads/work", "b.txt", "b1") +
        "reset refs/heads/side\nfrom refs/heads/work\n\n" +
        change("refs/heads/side", "a.txt", "side") +
        change("refs/heads/work", "a.txt", "a3") +
        change("refs/heads/work", "a.txt", "a4") +
        change("refs/heads/work", "a.txt", "a5"),
    );
    const head = await git(path, "rev-parse", "work");
    const history = await historyClient(path);
    const openedFrom = async (revision: string, name = "a.txt") => {
      const from = {
        oid: await git(path, "rev-parse", revision),
        path: name,
      };
      const { entries, start, root, complete } = await history.read(
        "a.txt",
        0,
        2,
        head,
        from,
      );
      return {
        subjects: entries.map(({ subject }) => subject),
        start: entries.find(({ oid }) => oid === start)?.subject,
        outside: root?.oid === from.oid,
        complete,
      };
    };

    expect(await openedFrom("work")).toEqual({
      subjects: ["a5", "a4"],
      start: "a5",
      outside: false,
      complete: false,
    });
    expect(await openedFrom("work~2")).toEqual({
      subjects: ["a5", "a4", "a3", "a2"],
      start: "a3",
      outside: false,
      complete: false,
    });
    expect(await openedFrom("work~3")).toMatchObject({ start: "a2" });
    expect(await openedFrom("side")).toEqual({
      subjects: ["side", "a2"],
      start: "side",
      outside: true,
      complete: false,
    });
    expect(await openedFrom("work~3", "b.txt")).toMatchObject({
      start: "b1",
      outside: true,
    });
    expect(await openedFrom("side", "b.txt")).toEqual({
      subjects: ["b1"],
      start: "b1",
      outside: true,
      complete: true,
    });
  });
});

async function commitAll(path: string, message: string) {
  await git(path, "add", "-A");
  await git(path, "commit", "-m", message);
}

async function historyClient(path: string) {
  const environment = await openTestEnvironment();
  const repositoryId = (await environment.remember(path)).id;
  const routes = environment.routes(FileHistoryApi);
  return {
    read: (
      file: string,
      skip: number,
      limit: number,
      head?: string,
      from?: FileRevision,
    ) =>
      routes.read({
        repositoryId,
        worktreePath: path,
        path: file,
        ...(head === undefined ? {} : { head }),
        ...(from === undefined ? {} : { from }),
        skip,
        limit,
      }),
  };
}

async function temporaryRepository() {
  const directory = await realpath(
    await mkdtemp(join(tmpdir(), "rebase file history ")),
  );
  onTestFinished(() => removeTemporaryDirectory(directory));
  const path = join(directory, "repository");
  await createRepository(path);
  return path;
}

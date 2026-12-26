import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { waitForObservation } from "#tests-support/observation.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

async function fixture() {
  const ignoreChecks: unknown[] = [];
  const ignoreAnswers: string[] = [];
  let duringRead: (() => Promise<void>) | undefined;
  let ignoreCheck: Promise<void> | undefined;
  const environment = await openTestEnvironment({
    git: (runner) => ({
      ...runner,
      run: async (command) => {
        if (command.arguments[0] === "check-ignore") {
          ignoreChecks.push(command.input);
          await ignoreCheck;
        } else {
          const during = duringRead;
          duringRead = undefined;
          await during?.();
        }
        const output = await runner.run(command);
        if (command.arguments[0] === "check-ignore")
          ignoreAnswers.push(output.stdout);
        return output;
      },
    }),
  });
  const directory = join(environment.home, "repository");
  await createRepository(directory, { commits: [] });
  await mkdir(join(directory, "deep", "folder"), { recursive: true });
  const write = (path: string, text: string) =>
    writeFile(join(directory, path), text);
  await write(".gitignore", "*.log\n");
  await write("deep/folder/file.txt", "one\n");
  await git(directory, "add", ".");
  await git(directory, "commit", "-m", "Files");
  const { id: repositoryId } = await environment.remember(directory);
  let edits = 0;
  environment.events.subscribe((_, repositoryIds, kind) => {
    if (kind === "Worktree" && repositoryIds?.includes(repositoryId))
      edits += 1;
  });
  const service = environment.routes(RepositoryChangesApi);
  const announced = (count: number) =>
    waitForObservation(() => expect(edits).toBe(count));
  return {
    write,
    announced,
    edits: () => edits,
    ignoreChecks,
    ignoreAnswers,
    holdIgnoreChecks: () => {
      const held = Promise.withResolvers<void>();
      ignoreCheck = held.promise;
      return held.resolve;
    },
    editDuringNextRead: (
      path: string,
      text: string,
      noticed: () => void = () => {},
    ) => {
      duringRead = async () => {
        await write(path, text);
        await waitForObservation(noticed);
      };
    },
    read: async () => {
      const { unstaged } = await service.read({
        repositoryId,
        worktreePath: directory,
        amend: false,
      });
      return unstaged.map(({ path }) => path);
    },
  };
}

describe.skipIf(process.platform === "win32")("edits outside the app", () => {
  it("announces each edit next to a changed file once until the changes are read again", async () => {
    const f = await fixture();
    await f.write("deep/folder/file.txt", "two\n");
    expect(await f.read()).toEqual(["deep/folder/file.txt"]);

    await f.write("deep/folder/new.txt", "new\n");
    await f.announced(1);
    await f.write("deep/folder/file.txt", "three\n");
    expect(await f.read()).toEqual([
      "deep/folder/file.txt",
      "deep/folder/new.txt",
    ]);
    await f.write("top.txt", "top\n");

    await f.announced(2);
  });

  it("leaves files that keep changing while they are read to the regular check", async () => {
    const f = await fixture();
    await f.read();
    await f.write("output.txt", "0\n");
    await f.announced(1);

    for (let edit = 1; edit <= 5; edit += 1) {
      f.editDuringNextRead("output.txt", `${edit}\n`);
      await f.read();
      await f.announced(Math.min(edit, 3) + 1);
    }
    await f.read();
    await f.write("output.txt", "later\n");

    await f.announced(5);
  });

  it("stops announcing when every read is met by a new file, however late its ignore check ends", async () => {
    const f = await fixture();
    await f.read();

    let limit = 0;
    for (let edit = 1; edit <= 6; edit += 1) {
      const release = f.holdIgnoreChecks();
      f.editDuringNextRead(`output-${edit}.txt`, "text\n", () =>
        expect(f.ignoreChecks).toHaveLength(edit),
      );
      await f.read();
      release();
      await waitForObservation(() =>
        expect(f.ignoreAnswers).toHaveLength(edit),
      );
      if (edit === 4) limit = f.edits();
    }

    expect(f.edits()).toBe(limit);
  });

  it("stays quiet about ignored files", async () => {
    const f = await fixture();
    await f.read();

    await f.write("build.log", "output\n");
    await waitForObservation(() =>
      expect(f.ignoreAnswers).toEqual(["./build.log\0"]),
    );
    await f.announced(0);
    await f.write("visible.txt", "text\n");

    await f.announced(1);
  });
});

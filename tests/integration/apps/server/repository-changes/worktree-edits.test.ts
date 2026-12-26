import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { RepositoryChangesApi } from "#contracts/repository-changes/repository-changes.contract.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { waitForObservation } from "#tests-support/observation.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

async function fixture() {
  const ignoreAnswers: string[] = [];
  const environment = await openTestEnvironment({
    git: (runner) => ({
      ...runner,
      run: async (command) => {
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
    ignoreAnswers,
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

  it("leaves a file that never stops changing to the next regular check", async () => {
    const f = await fixture();
    await f.read();

    for (let edit = 1; edit <= 5; edit += 1) {
      await f.write("output.txt", `${edit}\n`);
      await f.announced(edit);
      await f.read();
    }
    await f.write("output.txt", "more\n");
    await f.read();
    await f.write("output.txt", "later\n");

    await f.announced(6);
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

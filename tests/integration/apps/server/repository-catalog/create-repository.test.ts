import { randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { createRepositoryCreation } from "#server/features/repository-catalog/create-repository.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { waitForObservation } from "#tests-support/observation.ts";
import { openTestEnvironment } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

describe("creating repositories", () => {
  it("clones a remote into a new folder and remembers it under the requested id", async () => {
    const root = await temporaryDirectory();
    const remote = await bareRemote(root);
    const { routes } = await environment();
    const repositoryId = randomUUID();

    const cloned = await routes.clone({
      repositoryId,
      url: pathToFileURL(remote).href,
      path: join(root, "storefront"),
    });

    expect(cloned).toMatchObject({
      id: repositoryId,
      name: "storefront",
      path: join(root, "storefront"),
    });
    expect(await git(cloned.path, "log", "--format=%s")).toBe("initial");
    expect((await routes.list()).repositories.map(({ id }) => id)).toEqual([
      repositoryId,
    ]);
  });

  it("refuses a folder that already holds files and leaves it alone", async () => {
    const root = await temporaryDirectory();
    const remote = await bareRemote(root);
    const destination = join(root, "taken");
    await mkdir(destination);
    await writeFile(join(destination, "notes.txt"), "keep");
    const { routes } = await environment();

    await expect(
      routes.clone({
        repositoryId: randomUUID(),
        url: pathToFileURL(remote).href,
        path: destination,
      }),
    ).rejects.toEqual({
      _tag: "RepositoryNotCreated",
      reason: "DestinationNotEmpty",
    });
    expect(await readdir(destination)).toEqual(["notes.txt"]);
  });

  it("removes the half-cloned folder when the clone is cancelled", async () => {
    const root = await temporaryDirectory();
    const destination = join(root, "stalled");
    const { creation } = await environment({
      GIT_SSH_COMMAND: "cat >/dev/null #",
    });
    const cancel = new AbortController();

    const clone = creation.clone(
      {
        repositoryId: randomUUID(),
        url: "ssh://git.example.test/stalled.git",
        path: destination,
      },
      cancel.signal,
    );
    await waitForObservation(() => access(destination));
    cancel.abort();

    await expect(clone).rejects.toBe(cancel.signal.reason);
    expect(await exists(destination)).toBe(false);
  });

  it("creates the missing folders above a clone and removes them when it fails", async () => {
    const root = await temporaryDirectory();
    const remote = await bareRemote(root);
    const { routes } = await environment();
    const cloneFrom = (url: string) =>
      routes.clone({
        repositoryId: randomUUID(),
        url,
        path: join(root, "new", "nested", "shop"),
      });

    await expect(
      cloneFrom(pathToFileURL(join(root, "nowhere.git")).href),
    ).rejects.toMatchObject({ reason: "GitFailed" });
    expect(await exists(join(root, "new"))).toBe(false);

    const cloned = await cloneFrom(pathToFileURL(remote).href);
    expect(cloned.path).toBe(join(root, "new", "nested", "shop"));
  });

  it("initializes a folder that already holds files on the chosen branch", async () => {
    const root = await temporaryDirectory();
    const folder = join(root, "notes app");
    await mkdir(folder);
    await writeFile(join(folder, "README.md"), "# notes");
    const { routes } = await environment();

    const created = await routes.initialize({ path: folder, branch: "trunk" });

    expect(created).toMatchObject({ name: "notes app", path: folder });
    expect(await git(folder, "symbolic-ref", "--short", "HEAD")).toBe("trunk");
    expect(await git(folder, "status", "--porcelain")).toBe("?? README.md");
  });

  it("creates a missing folder but never a repository inside another one", async () => {
    const root = await temporaryDirectory();
    const outer = join(root, "outer");
    await createRepository(outer);
    const { routes } = await environment();

    const created = await routes.initialize({
      path: join(root, "fresh"),
      branch: "main",
    });
    const nested = routes.initialize({
      path: join(outer, "nested"),
      branch: "main",
    });

    expect(created.path).toBe(join(root, "fresh"));
    await expect(nested).rejects.toEqual({
      _tag: "RepositoryNotCreated",
      reason: "InsideRepository",
    });
    expect(await exists(join(outer, "nested"))).toBe(false);
  });

  it("creates nothing when the branch name is invalid", async () => {
    const root = await temporaryDirectory();
    const folder = join(root, "orders");
    await mkdir(folder);
    await writeFile(join(folder, "README.md"), "# orders");
    const { routes } = await environment();

    for (const path of [folder, join(root, "fresh")])
      await expect(
        routes.initialize({ path, branch: "bad name" }),
      ).rejects.toEqual({
        _tag: "RepositoryNotCreated",
        reason: "InvalidBranch",
      });

    expect(await readdir(root)).toEqual(["orders"]);
    expect(await readdir(folder)).toEqual(["README.md"]);
  });

  it("never creates a repository inside a bare one", async () => {
    const root = await temporaryDirectory();
    const remote = await bareRemote(root);
    const { routes } = await environment();

    await expect(
      routes.initialize({ path: remote, branch: "main" }),
    ).rejects.toEqual({
      _tag: "RepositoryNotCreated",
      reason: "InsideRepository",
    });
    expect(await exists(join(remote, ".git"))).toBe(false);
  });

  it("keeps the clone folder the user picked and refuses one that does not exist", async () => {
    const root = await temporaryDirectory();
    const { routes } = await environment();

    const before = await routes.defaults();
    await routes.setCloneFolder({ path: root });

    expect(before.cloneFolder).toBe(homedir());
    expect((await routes.defaults()).cloneFolder).toBe(root);
    await expect(
      routes.setCloneFolder({ path: join(root, "missing") }),
    ).rejects.toEqual({
      _tag: "RepositoryPathRejected",
      reason: "NotFound",
    });
  });
});

async function environment(gitEnvironment: Record<string, string> = {}) {
  const opened = await openTestEnvironment({
    git: (runner) => ({
      run: (command) =>
        runner.run({
          ...command,
          environment: { ...command.environment, ...gitEnvironment },
        }),
      stream: runner.stream,
    }),
  });
  return {
    routes: opened.routes(RepositoryCatalogApi),
    creation: createRepositoryCreation(opened),
  };
}

async function bareRemote(root: string) {
  const source = join(root, "source");
  const remote = join(root, "remote.git");
  await createRepository(source);
  await git(root, "clone", "--bare", source, remote);
  return remote;
}

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "rebase create "));
  onTestFinished(() => removeTemporaryDirectory(directory));
  return realpath(directory);
}

function exists(path: string) {
  return access(path).then(
    () => true,
    () => false,
  );
}

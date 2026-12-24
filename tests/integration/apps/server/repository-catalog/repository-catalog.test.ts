import {
  access,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import {
  type GitCommandRunner,
  gitFailed,
} from "#server/adapters/local-git/git-commands.ts";
import { createRepositoryCatalog } from "#server/features/repository-catalog/repository-catalog.ts";
import { repositoryCatalogTable } from "#server/persistence/environment-state.schema.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

describe("repository catalog", () => {
  it("reports unavailable Git without remembering the path", async () => {
    const root = await createTemporaryDirectory();
    const unavailable: GitCommandRunner = {
      run: () => Promise.reject(gitFailed("GitUnavailable")),
      stream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(gitFailed("GitUnavailable")),
        }),
      }),
    };
    const { catalog } = await catalogEnvironment(unavailable);

    await expect(catalog.remember(root)).rejects.toMatchObject({
      reason: "InspectionFailed",
    });
    expect(await catalog.list()).toEqual([]);
  });

  it("remembers one canonical worktree root and keeps its identity stable", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = join(root, "projects", "rebase git");
    const nestedPath = join(repositoryPath, "src", "nested");
    await createRepository(repositoryPath);
    await mkdir(nestedPath, { recursive: true });
    const { catalog } = await catalogEnvironment();

    const first = await catalog.remember(nestedPath);
    const second = await catalog.remember(repositoryPath);

    expect(first).toMatchObject({ name: "rebase git", path: repositoryPath });
    expect(first.id).toBe(second.id);
    expect(first.addedAt).toBe(second.addedAt);
    expect(await catalog.list()).toEqual([second]);
  });

  it("opens a linked worktree inside the project of its main worktree", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = join(root, "main");
    const worktreePath = join(root, "feature worktree");
    await createRepository(repositoryPath);
    await git(repositoryPath, "worktree", "add", worktreePath, "-b", "feature");
    const { catalog } = await catalogEnvironment();
    const main = await catalog.remember(repositoryPath);

    const opened = await catalog.remember(worktreePath);

    expect(opened).toMatchObject({ id: main.id, worktreePath });
    expect((await catalog.list()).map(({ path }) => path)).toEqual([
      repositoryPath,
    ]);
  });

  it("keeps a linked worktree that already is its own project", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = join(root, "main");
    const worktreePath = join(root, "feature worktree");
    await createRepository(repositoryPath);
    await git(repositoryPath, "worktree", "add", worktreePath, "-b", "feature");
    const { catalog } = await catalogEnvironment();

    const linked = await catalog.remember(worktreePath);
    await catalog.remember(repositoryPath);
    const reopened = await catalog.remember(worktreePath);
    const repositories = await catalog.list();

    expect(reopened.id).toBe(linked.id);

    expect(repositories.map(({ name, path }) => ({ name, path }))).toEqual([
      { name: "feature worktree", path: worktreePath },
      { name: "main", path: repositoryPath },
    ]);
    expect(repositories[0]?.logicalRepositoryId).toBe(
      repositories[1]?.logicalRepositoryId,
    );
    expect(repositories[0]?.color).toBe(repositories[1]?.color);
  });

  it("gives each new repository the color fewest repositories use", async () => {
    const root = await createTemporaryDirectory();
    const first = join(root, "first");
    const second = join(root, "second");
    const third = join(root, "third");
    const fourth = join(root, "fourth");
    await Promise.all(
      [first, second, third, fourth].map((path) => createRepository(path)),
    );
    const { catalog } = await catalogEnvironment();

    const blue = await catalog.remember(first);
    const green = await catalog.remember(second);
    const violet = await catalog.remember(third);
    await catalog.remove(green.id);
    const reused = await catalog.remember(fourth);
    const reopened = await catalog.remember(first);

    expect(
      [blue, green, violet, reused, reopened].map(({ color }) => color),
    ).toEqual(["blue", "green", "violet", "green", "blue"]);
  });

  it("creates a new logical identity after the last catalog entry is removed", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = join(root, "repository");
    await createRepository(repositoryPath);
    const { catalog } = await catalogEnvironment();

    const first = await catalog.remember(repositoryPath);
    await catalog.remove(first.id);
    const second = await catalog.remember(repositoryPath);

    expect(second.logicalRepositoryId).not.toBe(first.logicalRepositoryId);
  });

  it("repairs linked-worktree identities created before the identity migration", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = join(root, "main");
    const worktreePath = join(root, "feature");
    await createRepository(repositoryPath);
    await git(repositoryPath, "worktree", "add", worktreePath, "-b", "feature");
    const { catalog, context } = await catalogEnvironment();
    const feature = await catalog.remember(worktreePath);
    const main = await catalog.remember(repositoryPath);
    await context.write("Could not simulate legacy catalog", (database) =>
      database
        .update(repositoryCatalogTable)
        .set({ gitCommonDirectory: null, logicalRepositoryId: null }),
    );
    await context.write("Could not simulate legacy color", (database) =>
      database
        .update(repositoryCatalogTable)
        .set({ color: "red" })
        .where(eq(repositoryCatalogTable.id, feature.id)),
    );

    const repairedFeature = await catalog.find(feature.id);
    const repairedMain = await catalog.find(main.id);

    expect(repairedFeature?.logicalRepositoryId).toBeDefined();
    expect(repairedFeature?.logicalRepositoryId).toBe(
      repairedMain?.logicalRepositoryId,
    );
    expect(repairedFeature?.color).toBe(repairedMain?.color);
  });

  it("records an open and removes only the catalog entry", async () => {
    const root = await createTemporaryDirectory();
    const repositoryPath = join(root, "repository");
    await createRepository(repositoryPath);
    const { catalog } = await catalogEnvironment();
    const remembered = await catalog.remember(repositoryPath);

    const opened = await catalog.recordOpened(remembered.id);
    const removed = await catalog.remove(remembered.id);

    expect(opened.lastOpenedAt >= opened.addedAt).toBe(true);
    expect(removed.repositoryId).toBe(opened.id);
    expect(await catalog.list()).toEqual([]);
    await expect(access(repositoryPath)).resolves.toBeUndefined();
  });

  it("rejects malformed, missing, non-directory, and non-repository paths", async () => {
    const root = await createTemporaryDirectory();
    const plainDirectory = join(root, "plain");
    const plainFile = join(root, "plain-file");
    await mkdir(plainDirectory);
    await writeFile(plainFile, "plain", "utf8");
    const { catalog } = await catalogEnvironment();

    await expect(catalog.remember("relative")).rejects.toEqual(
      rejected("MalformedPath"),
    );
    await expect(catalog.remember(join(root, "missing"))).rejects.toEqual(
      rejected("NotFound"),
    );
    await expect(catalog.remember(plainFile)).rejects.toEqual(
      rejected("NotDirectory"),
    );
    await expect(catalog.remember(plainDirectory)).rejects.toEqual(
      rejected("NotRepository"),
    );
  });

  it("points a moved repository at its new folder and keeps its identity", async () => {
    const root = await createTemporaryDirectory();
    const [before, after, other] = ["photos", "archive", "other"].map((name) =>
      join(root, name),
    ) as [string, string, string];
    await createRepository(before);
    await createRepository(other, { commits: ["unrelated"] });
    const { catalog } = await catalogEnvironment();
    const added = await catalog.remember(before);
    const knownCommits = [await git(before, "rev-parse", "HEAD")];
    await rename(before, after);
    const locate = (path: string) =>
      catalog.locate({ repositoryId: added.id, path, knownCommits });

    await expect(catalog.find(added.id)).rejects.toMatchObject({
      _tag: "RepositoryRejected",
      reason: "FolderMissing",
    });
    await expect(locate(other)).rejects.toEqual(
      rejected("DifferentRepository"),
    );
    const located = await locate(after);

    expect(located).toEqual({ ...added, name: "archive", path: after });
    expect(await catalog.find(added.id)).toEqual(located);
  });

  it("refuses to point a repository at another project's folder", async () => {
    const root = await createTemporaryDirectory();
    const [first, second] = [join(root, "first"), join(root, "second")];
    await createRepository(first);
    await createRepository(second);
    const { catalog } = await catalogEnvironment();
    const { id } = await catalog.remember(first);
    await catalog.remember(second);

    await expect(
      catalog.locate({ repositoryId: id, path: second, knownCommits: [] }),
    ).rejects.toEqual(rejected("AlreadyAdded"));
  });

  it("reports missing repository ids for open and remove", async () => {
    const missingId = "00000000-0000-4000-8000-000000000099";
    const { catalog } = await catalogEnvironment();
    const missing = { _tag: "RepositoryRejected", reason: "Missing" };

    await expect(catalog.recordOpened(missingId)).rejects.toMatchObject(
      missing,
    );
    await expect(catalog.remove(missingId)).rejects.toMatchObject(missing);
  });
});

function rejected(reason: string) {
  return { _tag: "RepositoryPathRejected", reason };
}

async function catalogEnvironment(git?: GitCommandRunner) {
  const environment = await openTestEnvironment();
  return {
    catalog:
      git === undefined
        ? environment.catalog
        : createRepositoryCatalog(environment.context, git),
    context: environment.context,
  };
}

async function createTemporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "rebase catalog "));
  onTestFinished(() => removeTemporaryDirectory(directory));
  return realpath(directory);
}

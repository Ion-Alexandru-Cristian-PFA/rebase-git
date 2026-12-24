import { randomUUID } from "node:crypto";
import { realpath } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { and, asc, countDistinct, eq, ne, notExists, sql } from "drizzle-orm";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  type LocateRepository,
  type RememberedRepository,
  RepositoryCatalogApi,
  type RepositoryCatalogEntry,
  RepositoryColor,
  type RepositoryPathRejected,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import type { EnvironmentFeature } from "#server/adapters/environment-transport/environment-routes.ts";
import { route } from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type GitCommandRunner,
  isGitFailed,
  isGitRejection,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import type { RepositoryCreation } from "#server/features/repository-catalog/create-repository.ts";
import type { EnvironmentContext } from "#server/persistence/environment-context.ts";
import {
  repositoryCatalogTable,
  repositorySettingTable,
} from "#server/persistence/environment-state.schema.ts";

const realpathNative = promisify(realpath.native);

export type RepositoryCatalog = ReturnType<typeof createRepositoryCatalog>;

export function createRepositoryCatalog(
  context: EnvironmentContext,
  git: GitCommandRunner,
) {
  return {
    find: (repositoryId: string) => findRepository(context, git, repositoryId),
    list: () => listRepositories(context),
    locate: (input: LocateRepository) => locateRepository(context, git, input),
    recordOpened: (repositoryId: string) =>
      recordRepositoryOpened(context, repositoryId),
    remember: (path: string, repositoryId?: string) =>
      rememberRepository(context, git, path, repositoryId),
    remove: (repositoryId: string) => removeRepository(context, repositoryId),
  };
}

async function listRepositories(context: EnvironmentContext) {
  const repositories = await context.read(
    "Could not read repository catalog",
    (database) =>
      database
        .select()
        .from(repositoryCatalogTable)
        .orderBy(
          asc(repositoryCatalogTable.name),
          asc(repositoryCatalogTable.path),
        ),
  );
  return repositories.map(catalogEntry);
}

async function findRepository(
  context: EnvironmentContext,
  git: GitCommandRunner,
  repositoryId: string,
) {
  const repository = await context.read(
    "Could not read repository",
    (database) =>
      database
        .select()
        .from(repositoryCatalogTable)
        .where(eq(repositoryCatalogTable.id, repositoryId))
        .get(),
  );
  if (repository === undefined) return undefined;
  if (await isFolderMissing(repository.path))
    throw repositoryRejected(
      "FolderMissing",
      `${repository.name} is no longer at ${repository.path}.`,
    );
  return catalogEntry(await ensureRepositoryIdentity(context, git, repository));
}

function isFolderMissing(path: string) {
  return lstat(join(path, ".git")).then(
    () => false,
    (cause: unknown) =>
      ["ENOENT", "ENOTDIR"].includes(fileSystemErrorCode(cause) ?? ""),
  );
}

async function locateRepository(
  context: EnvironmentContext,
  git: GitCommandRunner,
  { repositoryId, path, knownCommits }: LocateRepository,
) {
  const found = await resolveRepository(git, path);
  if (
    knownCommits.length > 0 &&
    !(await hasAnyCommit(git, found.path, knownCommits))
  )
    throw repositoryPathRejected("DifferentRepository");
  const located = await context.write(
    "Could not locate repository",
    async (database) => {
      const holder = await database
        .select({ id: repositoryCatalogTable.id })
        .from(repositoryCatalogTable)
        .where(eq(repositoryCatalogTable.path, found.path))
        .get();
      if (holder !== undefined && holder.id !== repositoryId) return "Taken";
      return database
        .update(repositoryCatalogTable)
        .set({
          gitCommonDirectory: found.gitCommonDirectory,
          name: basename(found.path),
          path: found.path,
        })
        .where(eq(repositoryCatalogTable.id, repositoryId))
        .returning()
        .get();
    },
  );
  if (located === "Taken") throw repositoryPathRejected("AlreadyAdded");
  if (located === undefined) throw repositoryMissing();
  return catalogEntry(located);
}

async function hasAnyCommit(
  git: GitCommandRunner,
  directory: string,
  commits: readonly string[],
) {
  const known = await runRepositoryGit(git, directory, [
    "rev-list",
    "--no-walk",
    "--ignore-missing",
    ...commits,
  ]).catch(() => {
    throw repositoryPathRejected("InspectionFailed");
  });
  return known.trim() !== "";
}

async function ensureRepositoryIdentity(
  context: EnvironmentContext,
  git: GitCommandRunner,
  repository: typeof repositoryCatalogTable.$inferSelect,
) {
  if (
    repository.gitCommonDirectory !== null &&
    repository.logicalRepositoryId !== null
  ) {
    return repository;
  }

  try {
    const resolved = await resolveRepository(git, repository.path);
    return await context.write(
      "Could not repair repository identity",
      async (database) => {
        const linkedRepository = await database
          .select({
            color: repositoryCatalogTable.color,
            logicalRepositoryId: repositoryCatalogTable.logicalRepositoryId,
          })
          .from(repositoryCatalogTable)
          .where(
            and(
              eq(
                repositoryCatalogTable.gitCommonDirectory,
                resolved.gitCommonDirectory,
              ),
              ne(repositoryCatalogTable.id, repository.id),
            ),
          )
          .get();
        const logicalRepositoryId =
          linkedRepository?.logicalRepositoryId ??
          repository.logicalRepositoryId ??
          randomUUID();
        const repaired = await database
          .update(repositoryCatalogTable)
          .set({
            color: linkedRepository?.color ?? repository.color,
            gitCommonDirectory: resolved.gitCommonDirectory,
            logicalRepositoryId,
          })
          .where(eq(repositoryCatalogTable.id, repository.id))
          .returning()
          .get();
        return repaired ?? repository;
      },
    );
  } catch {
    return repository;
  }
}

async function rememberRepository(
  context: EnvironmentContext,
  git: GitCommandRunner,
  requestedPath: string,
  repositoryId: string = randomUUID(),
): Promise<RememberedRepository> {
  const repository = await resolveRepository(git, requestedPath);
  const project = await projectOfLinkedWorktree(context, git, repository);
  const reopened =
    project === undefined
      ? undefined
      : await saveRepositoryOpened(context, project.id);
  if (reopened !== undefined)
    return { ...catalogEntry(reopened), worktreePath: repository.path };
  const openedAt = new Date().toISOString();
  return context.write("Could not remember repository", async (database) => {
    const linkedRepository = await database
      .select({
        color: repositoryCatalogTable.color,
        logicalRepositoryId: repositoryCatalogTable.logicalRepositoryId,
      })
      .from(repositoryCatalogTable)
      .where(
        eq(
          repositoryCatalogTable.gitCommonDirectory,
          repository.gitCommonDirectory,
        ),
      )
      .get();
    const logicalRepositoryId =
      linkedRepository?.logicalRepositoryId ?? randomUUID();
    const color =
      linkedRepository?.color ??
      leastUsedColor(
        await database
          .select({
            color: repositoryCatalogTable.color,
            repositories: countDistinct(
              sql`coalesce(${repositoryCatalogTable.logicalRepositoryId}, ${repositoryCatalogTable.id})`,
            ),
          })
          .from(repositoryCatalogTable)
          .groupBy(repositoryCatalogTable.color),
      );
    const remembered = await database
      .insert(repositoryCatalogTable)
      .values({
        addedAt: openedAt,
        color,
        gitCommonDirectory: repository.gitCommonDirectory,
        id: repositoryId,
        lastOpenedAt: openedAt,
        logicalRepositoryId,
        name: basename(repository.path),
        path: repository.path,
      })
      .onConflictDoUpdate({
        set: {
          color,
          gitCommonDirectory: repository.gitCommonDirectory,
          lastOpenedAt: openedAt,
          logicalRepositoryId,
          name: basename(repository.path),
        },
        target: repositoryCatalogTable.path,
      })
      .returning()
      .get();
    return catalogEntry(requireStoredRepository(remembered));
  });
}

async function projectOfLinkedWorktree(
  context: EnvironmentContext,
  git: GitCommandRunner,
  worktree: ResolvedRepository,
) {
  if (worktree.main) return undefined;
  const entries = await context.read(
    "Could not read linked repositories",
    (database) =>
      database
        .select({
          id: repositoryCatalogTable.id,
          path: repositoryCatalogTable.path,
        })
        .from(repositoryCatalogTable)
        .where(
          eq(
            repositoryCatalogTable.gitCommonDirectory,
            worktree.gitCommonDirectory,
          ),
        ),
  );
  if (entries.some(({ path }) => path === worktree.path)) return undefined;
  for (const entry of entries) {
    const found = await resolveRepository(git, entry.path).catch(
      () => undefined,
    );
    if (
      found?.main &&
      found.path === entry.path &&
      found.gitCommonDirectory === worktree.gitCommonDirectory
    )
      return entry;
  }
  return undefined;
}

function leastUsedColor(
  usage: readonly {
    readonly color: RepositoryColor;
    readonly repositories: number;
  }[],
): RepositoryColor {
  const repositoriesWith = (color: RepositoryColor) =>
    usage.find((used) => used.color === color)?.repositories ?? 0;
  return RepositoryColor.options.reduce((least, color) =>
    repositoriesWith(color) < repositoriesWith(least) ? color : least,
  );
}

function saveRepositoryOpened(
  context: EnvironmentContext,
  repositoryId: string,
) {
  return context.write("Could not record repository open", async (database) =>
    database
      .update(repositoryCatalogTable)
      .set({ lastOpenedAt: new Date().toISOString() })
      .where(eq(repositoryCatalogTable.id, repositoryId))
      .returning()
      .get(),
  );
}

async function recordRepositoryOpened(
  context: EnvironmentContext,
  repositoryId: string,
) {
  const repository = await saveRepositoryOpened(context, repositoryId);
  if (repository === undefined) throw repositoryMissing();
  return catalogEntry(repository);
}

async function removeRepository(
  context: EnvironmentContext,
  repositoryId: string,
) {
  const removed = await context.write(
    "Could not remove repository",
    async (database) => {
      const removed = await database
        .delete(repositoryCatalogTable)
        .where(eq(repositoryCatalogTable.id, repositoryId))
        .returning({
          id: repositoryCatalogTable.id,
          logicalRepositoryId: repositoryCatalogTable.logicalRepositoryId,
        })
        .get();
      if (removed === undefined) return undefined;
      const logicalRepositoryId = removed.logicalRepositoryId ?? removed.id;
      await database.delete(repositorySettingTable).where(
        and(
          eq(repositorySettingTable.repositoryId, logicalRepositoryId),
          notExists(
            database
              .select({ id: repositoryCatalogTable.id })
              .from(repositoryCatalogTable)
              .where(
                eq(
                  sql`coalesce(${repositoryCatalogTable.logicalRepositoryId}, ${repositoryCatalogTable.id})`,
                  logicalRepositoryId,
                ),
              ),
          ),
        ),
      );
      return { repositoryId: removed.id };
    },
  );
  if (removed === undefined) throw repositoryMissing();
  return removed;
}

type ResolvedRepository = Awaited<ReturnType<typeof resolveRepository>>;

async function resolveRepository(git: GitCommandRunner, requestedPath: string) {
  if (
    requestedPath.length === 0 ||
    requestedPath.length > 4_096 ||
    requestedPath.includes("\0") ||
    !isAbsolute(requestedPath)
  )
    throw repositoryPathRejected("MalformedPath");
  const selectedPath = await canonicalizePath(requestedPath);
  const metadata = await stat(selectedPath).catch((cause: unknown) => {
    throw repositoryPathRejected(fileSystemRejectionReason(cause));
  });
  if (!metadata.isDirectory()) throw repositoryPathRejected("NotDirectory");
  const resolved = await resolveGitPaths(git, selectedPath);
  const [path, gitCommonDirectory, gitDirectory] = await Promise.all([
    canonicalizePath(resolved.worktreeRoot),
    canonicalizePath(resolved.commonDirectory),
    canonicalizePath(resolved.gitDirectory),
  ]);
  return {
    gitCommonDirectory,
    main: gitDirectory === gitCommonDirectory,
    path,
  };
}

function canonicalizePath(path: string) {
  return realpathNative(path).catch((cause: unknown) => {
    throw repositoryPathRejected(fileSystemRejectionReason(cause));
  });
}

async function resolveGitPaths(git: GitCommandRunner, path: string) {
  const output = await runRepositoryGit(
    git,
    path,
    [
      "rev-parse",
      "--path-format=absolute",
      "--show-toplevel",
      "--git-common-dir",
      "--git-dir",
    ],
    { maxOutputBytes: 8_192, timeoutMilliseconds: 5_000 },
  ).catch((cause: unknown) => {
    throw isGitFailed(cause) && isGitRejection(cause)
      ? repositoryPathRejected("NotRepository")
      : repositoryPathRejected("InspectionFailed");
  });
  const [worktreeRoot, commonDirectory, gitDirectory, ...extra] = output
    .trim()
    .split("\n");
  if (
    worktreeRoot === undefined ||
    commonDirectory === undefined ||
    gitDirectory === undefined ||
    extra.length > 0 ||
    !isAbsolute(worktreeRoot) ||
    !isAbsolute(commonDirectory)
  )
    throw repositoryPathRejected("NotRepository");
  return { commonDirectory, gitDirectory, worktreeRoot };
}

function fileSystemRejectionReason(cause: unknown) {
  return fileSystemErrorCode(cause) === "ENOENT"
    ? ("NotFound" as const)
    : ("InspectionFailed" as const);
}

function fileSystemErrorCode(cause: unknown) {
  return typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : undefined;
}

function repositoryPathRejected(
  reason: RepositoryPathRejected["reason"],
): RepositoryPathRejected {
  return { _tag: "RepositoryPathRejected", reason };
}

function repositoryMissing() {
  return repositoryRejected(
    "Missing",
    "This repository is no longer available.",
  );
}

function requireStoredRepository(
  repository: typeof repositoryCatalogTable.$inferSelect | undefined,
) {
  if (repository === undefined) {
    throw new Error("The remembered repository was not returned.");
  }
  return repository;
}

function catalogEntry(
  repository: typeof repositoryCatalogTable.$inferSelect,
): RepositoryCatalogEntry {
  return {
    addedAt: repository.addedAt,
    color: repository.color,
    id: repository.id,
    lastOpenedAt: repository.lastOpenedAt,
    ...(repository.logicalRepositoryId === null
      ? {}
      : { logicalRepositoryId: repository.logicalRepositoryId }),
    name: repository.name,
    path: repository.path,
  };
}

export function repositoryCatalogFeature(
  catalog: RepositoryCatalog,
  creation: RepositoryCreation,
  events: EnvironmentEventPublisher,
): EnvironmentFeature {
  const api = RepositoryCatalogApi;
  return {
    routes: [
      route(api.list, async () => {
        const [repositories, homeFolder] = await Promise.all([
          catalog.list(),
          realpathNative(homedir()).catch(() => homedir()),
        ]);
        return { homeFolder, repositories };
      }),
      route(api.remember, (input) => catalog.remember(input.path)),
      route(api.locate, async (input) => {
        const located = await catalog.locate(input);
        events.publishChanged([located.id]);
        return located;
      }),
      route(api.recordOpened, (input) =>
        catalog.recordOpened(input.repositoryId),
      ),
      route(api.remove, (input) => catalog.remove(input.repositoryId)),
      route(api.defaults, () => creation.defaults()),
      route(api.setCloneFolder, (input) => creation.setCloneFolder(input.path)),
      route(api.clone, (input, { signal }) => creation.clone(input, signal)),
      route(api.initialize, (input) => creation.initialize(input)),
    ],
  };
}

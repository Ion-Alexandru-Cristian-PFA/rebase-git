import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import {
  inRequest,
  requestScopedGit,
} from "#server/adapters/environment-transport/environment-routes.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  canonicalizePath,
  createWorktreeLocations,
} from "#server/repository/repository-access.ts";
import {
  createRepositoryCoordination,
  type RepositoryWritePolicy,
} from "#server/repository/repository-coordination.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

const recoverPolicy: RepositoryWritePolicy = {
  name: "recover",
  locks: { refs: "wait", worktree: "wait" },
  duringOperation: "proceed",
};

let worktree = "";
let resolutions = 0;
beforeEach(async () => {
  worktree = await mkdtemp(join(tmpdir(), "rebase-coordination-"));
  await mkdir(join(worktree, ".git"));
  resolutions = 0;
});
afterEach(() => removeTemporaryDirectory(worktree));

function coordinationRun() {
  const git: GitCommandRunner = {
    stream: async function* () {},
    run: async () => {
      resolutions++;
      return {
        exitCode: 0,
        stderr: "",
        stdout: `${worktree}\n${tmpdir()}\n${tmpdir()}\n`,
      };
    },
  };
  const coordination = createRepositoryCoordination(
    git,
    createWorktreeLocations(git),
  );
  return (operation: () => Promise<void> = async () => {}) =>
    coordination.run(worktree, recoverPolicy, operation).catch(() => {});
}

it("resolves a worktree's Git directories once until an operation fails", async () => {
  const run = coordinationRun();

  await run();
  await run();
  const resolutionsBeforeFailure = resolutions;
  await run(() => Promise.reject(new Error("rejected")));
  await run();

  expect(resolutionsBeforeFailure).toBe(1);
  expect(resolutions).toBe(2);
});

it("finishes a shared read when the request that started it is cancelled", async () => {
  const running = Promise.withResolvers<void>();
  const locations = createWorktreeLocations(
    requestScopedGit({
      stream: async function* () {},
      run: async ({ signal }) => {
        resolutions++;
        await new Promise<void>((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
          void running.promise.then(resolve);
        });
        return {
          exitCode: 0,
          stderr: "",
          stdout: `${worktree}\n${tmpdir()}\n${tmpdir()}\n`,
        };
      },
    }),
  );
  const cancelled = new AbortController();
  const first = inRequest(
    { procedure: "first", signal: cancelled.signal },
    () => locations.read(worktree),
  );
  await expect.poll(() => resolutions).toBe(1);
  const second = inRequest(
    { procedure: "second", signal: new AbortController().signal },
    () => locations.read(worktree),
  );

  cancelled.abort();
  running.resolve();

  const root = await canonicalizePath(worktree);
  await expect(second).resolves.toMatchObject({ root });
  await expect(first).resolves.toMatchObject({ root });
  expect(resolutions).toBe(1);
});

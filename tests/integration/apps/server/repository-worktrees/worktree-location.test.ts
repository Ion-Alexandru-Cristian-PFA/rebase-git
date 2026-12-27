import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  RepositoryWorktreesApi,
  WorktreeLocationApi,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { createRepository } from "#tests-support/git.ts";
import { openIsolatedTestEnvironment } from "#tests-support/server.ts";

describe("worktree location with real Git", () => {
  it("creates worktrees where Rebase says, unless the project says otherwise", async () => {
    const { environment } = await openIsolatedTestEnvironment("rebase trees ");
    const { home } = environment;
    const worktreePath = join(home, "code", "payments");
    await createRepository(worktreePath, {
      branches: ["a/b", "beside", "shared", "own", "back"],
    });
    const { id: repositoryId } = await environment.remember(worktreePath);
    const location = environment.routes(WorktreeLocationApi);
    const { create, folder } = environment.routes(RepositoryWorktreesApi);
    const open = async (name: string) =>
      (
        await create({
          repositoryId,
          worktreePath,
          start: { _tag: "Branch", name },
        })
      ).worktreePath;
    const shared = { _tag: "Folder", path: join(home, "all trees") } as const;
    const own = { _tag: "Folder", path: join(home, "own") } as const;

    expect(await location.read(undefined)).toEqual({ _tag: "Rebase" });
    expect(await open("a/b")).toBe(
      join(home, ".rebase", "worktrees", "payments", "a-b"),
    );

    await location.save({ value: { _tag: "NextToProject" } });
    expect(await open("beside")).toBe(
      join(home, "code", "payments.worktrees", "beside"),
    );

    await location.save({ value: shared });
    expect(await open("shared")).toBe(join(shared.path, "payments", "shared"));

    expect(await location.saveRepository({ repositoryId, value: own })).toEqual(
      { repository: own, server: shared },
    );
    expect(await open("own")).toBe(join(own.path, "own"));

    await location.saveRepository({ repositoryId, value: { _tag: "Rebase" } });
    expect(await folder({ repositoryId, worktreePath })).toEqual({
      path: join(home, ".rebase", "worktrees", "payments"),
    });
    expect(await open("back")).toBe(
      join(home, ".rebase", "worktrees", "payments", "back"),
    );
    expect(
      await location.saveRepository({ repositoryId, value: null }),
    ).toEqual({ repository: null, server: shared });
  });
});

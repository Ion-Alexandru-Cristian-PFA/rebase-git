import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { environmentIdleShutdownPath } from "#contracts/environment-authorization/environment-authorization.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { TerminalsApi } from "#contracts/terminal/terminal.contract.ts";
import { readRuntimeMarker } from "#server/app/runtime/runtime-marker.ts";
import { createRepository } from "#tests-support/git.ts";
import { openTestServer } from "#tests-support/server.ts";

it("finishes a checkout before another server can take over", async () => {
  const switching = Promise.withResolvers<void>();
  const disconnected = Promise.withResolvers<void>();
  let runningAfterCheckout = false;
  const server = await openTestServer({
    git: (local) => ({
      ...local,
      run: async (command) => {
        if (command.arguments[0] !== "switch") return local.run(command);
        switching.resolve();
        await disconnected.promise;
        const output = await local.run(command);
        runningAfterCheckout = existsSync(
          join(server.home, ".rebase", "runtime", "runtime.json"),
        );
        return output;
      },
    }),
  });
  const worktreePath = join(server.home, "repository");
  await createRepository(worktreePath, { branches: ["next"] });
  const requests = server.requests(server.owner);
  const { id: repositoryId } = await requests(RepositoryCatalogApi.remember, {
    path: worktreePath,
  });
  const checkout = requests(RepositoryRefsApi.checkout, {
    repositoryId,
    worktreePath,
    target: { _tag: "LocalBranch", name: "next" },
  });
  await switching.promise;

  const closing = server.close();
  await expect(checkout).rejects.toBeDefined();
  disconnected.resolve();
  await closing;

  expect(runningAfterCheckout).toBe(true);
});

it("opens no terminal once it accepted to stop because it was idle", async () => {
  const stopping = Promise.withResolvers<void>();
  const server = await openTestServer({ requestShutdown: stopping.resolve });
  const worktreePath = join(server.home, "repository");
  await createRepository(worktreePath);
  const requests = server.requests(server.owner);
  const { id: repositoryId } = await requests(RepositoryCatalogApi.remember, {
    path: worktreePath,
  });
  const marker = await readRuntimeMarker(
    join(server.home, ".rebase", "runtime", "runtime.json"),
  );

  await expect
    .poll(async () => {
      const response = await fetch(
        `${server.origin}${environmentIdleShutdownPath}`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${marker?.controlToken}` },
        },
      );
      return response.status;
    })
    .toBe(202);
  await stopping.promise;

  await expect(
    requests(TerminalsApi.open, {
      repositoryId,
      worktreePath,
      cols: 80,
      rows: 24,
    }),
  ).rejects.toBeDefined();
});

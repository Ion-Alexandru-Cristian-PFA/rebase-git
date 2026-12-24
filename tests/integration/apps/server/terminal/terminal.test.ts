import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { TerminalsApi } from "#contracts/terminal/terminal.contract.ts";
import { createRepository } from "#tests-support/git.ts";
import { openTestServer } from "#tests-support/server.ts";

it.skipIf(process.platform === "win32")(
  "asks before it closes a shell that runs a script",
  async () => {
    const server = await openTestServer();
    const worktreePath = join(server.home, "repository");
    await createRepository(worktreePath);
    await writeFile(
      join(worktreePath, "wait.sh"),
      "#!/bin/sh\necho waiting\nread line\n",
      {
        mode: 0o755,
      },
    );
    const requests = server.requests(server.owner);
    const { id: repositoryId } = await requests(RepositoryCatalogApi.remember, {
      path: worktreePath,
    });
    const worktree = { repositoryId, worktreePath };
    const { id } = await requests(TerminalsApi.open, {
      ...worktree,
      cols: 80,
      rows: 24,
    });
    let output = "";
    void (await server.connect(server.owner))
      .subscribe(
        TerminalsApi.attach,
        { id, since: 0 },
        (chunk) => {
          if (chunk._tag !== "Exited") output += chunk.data;
        },
        new AbortController().signal,
      )
      .catch(() => undefined);
    await requests(TerminalsApi.write, { id, data: "./wait.sh\r" });
    await expect.poll(() => output).toContain("waiting");

    const refused = await requests(TerminalsApi.close, {
      ...worktree,
      id,
    }).catch((failure) => failure);
    expect(refused).toMatchObject({
      _tag: "Rejected",
      failure: { _tag: "TerminalBusy", command: expect.any(String) },
    });
    await requests(TerminalsApi.close, {
      ...worktree,
      id,
      stop: refused.failure.command,
    });
    expect(await requests(TerminalsApi.list, worktree)).toEqual({
      terminals: [],
    });
  },
);

it("runs the user's shell in the worktree over the environment socket until it exits", async () => {
  const server = await openTestServer();
  const worktreePath = join(server.home, "repository");
  await createRepository(worktreePath);
  vi.stubEnv("GIT_DIR", "/another-repository/.git");
  const requests = server.requests(server.owner);
  const { id: repositoryId } = await requests(RepositoryCatalogApi.remember, {
    path: worktreePath,
  });
  const worktree = { repositoryId, worktreePath };
  const subscribe = (await server.connect(server.owner)).subscribe;

  const terminal = await requests(TerminalsApi.open, {
    ...worktree,
    cols: 200,
    rows: 40,
  });
  let output = "";
  let exited = false;
  const attached = subscribe(
    TerminalsApi.attach,
    { id: terminal.id, since: 0 },
    (chunk) => {
      if (chunk._tag === "Exited") exited = true;
      else output += chunk.data;
    },
    new AbortController().signal,
  );
  await requests(TerminalsApi.write, {
    id: terminal.id,
    data: "git rev-parse --is-inside-work-tree\r",
  });

  await expect.poll(() => output).toContain("true");
  await expect
    .poll(() => requests(TerminalsApi.list, worktree))
    .toEqual({
      terminals: [
        process.platform === "win32"
          ? terminal
          : { ...terminal, folder: await realpath(worktreePath) },
      ],
    });

  await requests(TerminalsApi.write, { id: terminal.id, data: "exit\r" });
  await attached;
  expect(exited).toBe(true);
  expect(await requests(TerminalsApi.list, worktree)).toEqual({
    terminals: [],
  });
});

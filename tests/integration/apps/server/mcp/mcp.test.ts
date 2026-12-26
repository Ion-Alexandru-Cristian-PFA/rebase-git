import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { readRuntimeMarker } from "#server/app/runtime/runtime-marker.ts";
import { bridgeMcp } from "#server/cli/mcp-bridge.ts";
import { environmentPaths } from "#server/persistence/storage/environment-paths.ts";
import { createRepository, git } from "#tests-support/git.ts";
import { openTestServer } from "#tests-support/server.ts";

describe("MCP", () => {
  it("lists tools with their arguments and says which ones are dangerous", async () => {
    const { ask } = await agent();

    const { tools } = (await ask("tools/list")).result;

    expect(
      tools.find(({ name }: { name: string }) => name === "group_branches"),
    ).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: {
        type: "object",
        required: ["repositoryId", "worktreePath", "names", "group"],
      },
    });
    const dangerous = tools.flatMap(
      (tool: { name: string; annotations: { destructiveHint: boolean } }) =>
        tool.annotations.destructiveHint ? [tool.name] : [],
    );
    expect(dangerous).toEqual(
      expect.arrayContaining(["push", "delete_branches", "reset_branch"]),
    );
    for (const { inputSchema } of tools)
      expect(inputSchema.type).toBe("object");
    expect(JSON.stringify(tools)).not.toContain('"readOnly":');
  });

  it("puts branches in a group in a real repository", async () => {
    const { call, home } = await agent();
    const path = join(home, "repository");
    await createRepository(path);
    await git(path, "branch", "idea");

    const { id: repositoryId } = await call("add_repository", { path });
    await call("group_branches", {
      repositoryId,
      worktreePath: path,
      names: ["idea"],
      group: "Ideas",
    });

    expect(
      (await call("read_branch_details", { repositoryId })).branches,
    ).toContainEqual(expect.objectContaining({ name: "idea", group: "Ideas" }));
  });

  it("tells the open app about a repository the agent added", async () => {
    const { call, connect, home, owner } = await agent();
    const changed = vi.fn();
    await connect(owner, { changed });
    const path = join(home, "repository");
    await createRepository(path);
    changed.mockClear();

    await call("add_repository", { path });

    await expect
      .poll(() => changed.mock.calls)
      .toContainEqual([undefined, undefined]);
  });

  it("tells the agent why a call was refused", async () => {
    const { ask, call, home } = await agent();
    const path = join(home, "repository");
    await createRepository(path);
    const { id: repositoryId } = await call("add_repository", { path });

    const refused = await ask("tools/call", {
      name: "rename_branch",
      arguments: {
        repositoryId,
        worktreePath: path,
        name: "gone",
        newName: "found",
      },
    });
    expect(refused.result.isError).toBe(true);
    expect(JSON.parse(refused.result.content[0].text)).toMatchObject({
      _tag: "RefMissing",
      name: "gone",
    });

    const invalid = await ask("tools/call", {
      name: "group_branches",
      arguments: { repositoryId },
    });
    expect(invalid.result.isError).toBe(true);
    expect(invalid.result.content[0].text).toContain("names");

    expect(await ask("tools/call", { name: "format_disk" })).toMatchObject({
      error: { code: -32602 },
    });
  });

  it("drops a call when the agent leaves before it reaches the server", async () => {
    const { call, home, reach } = await agent();
    const path = join(home, "repository");
    await createRepository(path);
    const input = new PassThrough();
    const started = Promise.withResolvers<void>();

    const closed = bridgeMcp(input, new PassThrough(), async () => {
      await started.promise;
      return reach();
    });
    input.end(
      message("tools/call", { name: "add_repository", arguments: { path } }),
    );
    await once(input, "close");
    started.resolve();
    await closed;

    expect((await call("list_repositories", {})).repositories).toEqual([]);
  });

  it("speaks to agents that open with a handshake and to those that do not", async () => {
    const { ask } = await agent();
    const meta = (version: string) => ({
      _meta: {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    });

    expect(
      (await ask("initialize", { protocolVersion: "2025-06-18" })).result,
    ).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "rebase" },
    });
    expect(
      (await ask("server/discover", meta("2026-07-28"))).result,
    ).toMatchObject({
      resultType: "complete",
      supportedVersions: ["2026-07-28"],
    });
    for (const capabilities of [undefined, null])
      expect(
        await ask("tools/list", {
          _meta: {
            ...meta("2026-07-28")._meta,
            "io.modelcontextprotocol/clientCapabilities": capabilities,
          },
        }),
      ).toMatchObject({ error: { code: -32602 } });
    expect(await ask("tools/list", meta("2030-01-01"))).toMatchObject({
      error: { code: -32022, data: { supported: ["2026-07-28"] } },
    });
  });
});

async function agent() {
  const server = await openTestServer();
  const paths = environmentPaths(join(server.home, ".rebase"));
  const reach = async () => {
    const marker = await readRuntimeMarker(paths.runtimeMarker);
    if (marker === undefined) throw new Error("The server is not running.");
    return marker;
  };
  const input = new PassThrough();
  const output = new PassThrough();
  const answers = createInterface({ input: output })[Symbol.asyncIterator]();
  const closed = bridgeMcp(input, output, reach);
  onTestFinished(async () => {
    input.end();
    await closed;
  });
  const ask = async (method: string, params: object = {}) => {
    input.write(message(method, params));
    return JSON.parse((await answers.next()).value ?? "");
  };
  return {
    ask,
    call: async (name: string, input: object) => {
      const { result } = await ask("tools/call", { name, arguments: input });
      expect(result.isError, result.content[0].text).toBeUndefined();
      return JSON.parse(result.content[0].text);
    },
    connect: server.connect,
    home: server.home,
    owner: server.owner,
    reach,
  };
}

function message(method: string, params: object) {
  return `${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`;
}

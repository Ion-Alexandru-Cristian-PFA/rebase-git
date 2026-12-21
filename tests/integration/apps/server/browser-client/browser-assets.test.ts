import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { respondWithBrowserAsset } from "#server/adapters/browser-assets.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

it("keeps fingerprinted assets in memory and reads the entry point again", async () => {
  const root = await mkdtemp(join(tmpdir(), "rebase assets "));
  onTestFinished(() => removeTemporaryDirectory(root));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "assets", "app-1.js"), "application");
  await writeFile(join(root, "index.html"), "first");
  const server = createServer((request, response) => {
    void respondWithBrowserAsset(request, response, root);
  });
  await new Promise<void>((listening) => {
    server.listen(0, "127.0.0.1", listening);
  });
  onTestFinished(() => {
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const read = async (path: string) => (await fetch(origin + path)).text();
  expect(await read("/assets/app-1.js")).toBe("application");
  expect(await read("/")).toBe("first");

  await rm(join(root, "assets", "app-1.js"));
  await writeFile(join(root, "index.html"), "second");

  expect(await read("/assets/app-1.js")).toBe("application");
  expect(await read("/")).toBe("second");
  expect((await fetch(origin, { method: "HEAD" })).status).toBe(200);
  expect(
    (await fetch(`${origin}/assets/app-2.js`, { method: "HEAD" })).status,
  ).toBe(404);
});

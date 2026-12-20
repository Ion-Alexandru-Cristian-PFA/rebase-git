import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { cacheByGitEntry } from "#server/adapters/local-git/git-commands.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

let parent = "";
let reads: string[] = [];
beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "rebase-git-entry-cache-"));
  reads = [];
});
afterEach(() => removeTemporaryDirectory(parent));

async function repository(name: string) {
  const path = join(parent, name);
  await mkdir(join(path, ".git"), { recursive: true });
  return path;
}

function countingCache() {
  return cacheByGitEntry(async (directory) => {
    reads.push(directory);
    return reads.length;
  });
}

it("reads each repository once", async () => {
  const first = await repository("first");
  const second = await repository("second");
  const cache = countingCache();

  const values = [
    await cache.read(first),
    await cache.read(first),
    await cache.read(second),
  ];

  expect(values).toEqual([1, 1, 2]);
  expect(reads).toEqual([first, second]);
});

it("reads again when the repository is replaced", async () => {
  const path = await repository("replaced");
  const cache = countingCache();
  await cache.read(path);

  await mkdir(join(path, "replacement"));
  await rm(join(path, ".git"), { recursive: true });
  await rename(join(path, "replacement"), join(path, ".git"));
  await cache.read(path);

  expect(reads).toEqual([path, path]);
});

it("keeps the value when Git publishes a new index", async () => {
  const path = await repository("indexed");
  const cache = countingCache();
  await cache.read(path);

  await writeFile(join(path, ".git", "index.lock"), "");
  await rename(join(path, ".git", "index.lock"), join(path, ".git", "index"));
  await cache.read(path);

  expect(reads).toEqual([path]);
});

it("reads again after the repository is forgotten", async () => {
  const path = await repository("forgotten");
  const cache = countingCache();
  await cache.read(path);

  cache.forget(path);
  await cache.read(path);

  expect(reads).toEqual([path, path]);
});

it("shares a read that is still running", async () => {
  const path = await repository("concurrent");
  const running = Promise.withResolvers<number>();
  const cache = cacheByGitEntry((directory) => {
    reads.push(directory);
    return running.promise;
  });
  const values = Promise.all([
    cache.read(path),
    cache.read(path),
    cache.read(path),
  ]);
  await expect.poll(() => reads.length).toBeGreaterThan(0);

  running.resolve(1);

  await expect(values).resolves.toEqual([1, 1, 1]);
  expect(reads).toEqual([path]);
});

it("reads again after a read fails", async () => {
  const path = await repository("failing");
  const cache = cacheByGitEntry(async (directory) => {
    reads.push(directory);
    if (reads.length === 1) throw new Error("unreadable");
    return reads.length;
  });

  await expect(cache.read(path)).rejects.toThrow("unreadable");

  await expect(cache.read(path)).resolves.toBe(2);
});

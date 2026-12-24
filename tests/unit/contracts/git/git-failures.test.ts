import { expect, it } from "vite-plus/test";
import {
  RepositoryRejected,
  repositoryRejected,
} from "#contracts/git/git-failures.contract.ts";

it("keeps the start and the end of Git output that is too long to send", () => {
  const output = [
    "error: Your local changes would be overwritten",
    ...Array.from({ length: 2_000 }, (_, i) => `src/file-${i}.ts`),
    "2000 problems",
  ].join("\n");

  const rejected = repositoryRejected("GitFailed", output);

  expect(RepositoryRejected.parse(rejected)).toEqual(rejected);
  expect(rejected.detail).toMatch(/^error: Your local changes/);
  expect(rejected.detail).toMatch(/\n…\n/);
  expect(rejected.detail).toMatch(/\n2000 problems$/);
});

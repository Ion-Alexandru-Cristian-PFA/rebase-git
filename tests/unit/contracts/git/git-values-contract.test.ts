import { describe, expect, it } from "vite-plus/test";
import {
  RepositoryRejected,
  repositoryRejected,
} from "#contracts/git/git-failures.contract.ts";
import {
  ObjectId,
  RepositoryId,
  RepositoryPath,
} from "#contracts/git/git-values.contract.ts";

describe("git contracts", () => {
  it("accepts sha1 and sha256 object ids only", () => {
    const decode = ObjectId.parse;
    expect(decode("a".repeat(40))).toBe("a".repeat(40));
    expect(decode("b".repeat(64))).toBe("b".repeat(64));
    expect(() => decode("a".repeat(39))).toThrow();
    expect(() => decode("A".repeat(40))).toThrow();
  });

  it("accepts only version four uuids as repository ids", () => {
    const decode = RepositoryId.parse;
    expect(decode("00000000-0000-4000-8000-000000000001")).toBe(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(() => decode("repository")).toThrow();
  });

  it("bounds repository paths", () => {
    const decode = RepositoryPath.parse;
    expect(decode("x".repeat(4_096))).toHaveLength(4_096);
    expect(() => decode("")).toThrow();
    expect(() => decode("x".repeat(4_097))).toThrow();
  });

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
});

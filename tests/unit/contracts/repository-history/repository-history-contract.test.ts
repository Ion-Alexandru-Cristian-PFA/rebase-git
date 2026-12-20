import { describe, expect, it } from "vite-plus/test";
import { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import { historyCommit, historyOid } from "#tests-support/history.ts";

describe("repository history contract", () => {
  it("bounds commit text by its UTF-8 size", () => {
    const withSubject = (subject: string) =>
      RepositoryCommit.safeParse(historyCommit(historyOid(1), [], 0, subject))
        .success;

    expect(withSubject("x".repeat(1_048_576))).toBe(true);
    expect(withSubject("x".repeat(1_048_577))).toBe(false);
    expect(withSubject("漢".repeat(349_525))).toBe(true);
    expect(withSubject("漢".repeat(349_526))).toBe(false);
  });
});

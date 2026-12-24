import { expect, it } from "vite-plus/test";
import { commitId, repositoryOperation } from "#tests-support/fixtures.ts";
import {
  operationFinished,
  operationTitle,
} from "#web/features/operation-recovery/operation-messages.ts";

const step = (action: "pick" | "drop", subject: string) => ({
  commit: commitId,
  action,
  subject,
  done: true,
});

it.each([
  [{ kind: "merge", mergedBranch: "main" }, "Merging main into topic"],
  [{ kind: "merge", commit: commitId }, "Merging aaaaaaaa into topic"],
  [
    { kind: "rebase", onto: { name: "origin/main", commit: commitId } },
    "Rebasing topic onto origin/main",
  ],
  [
    { kind: "rebase", steps: [step("drop", "Debug"), step("pick", "Retry")] },
    "Dropping “Debug” from topic",
  ],
  [
    { kind: "cherry-pick", subject: "Add retry" },
    "Cherry-picking “Add retry” onto topic",
  ],
  [{ kind: "revert", subject: "Add retry" }, "Reverting “Add retry” on topic"],
  [
    { kind: "revert", subject: "Add retry", branch: null },
    "Reverting “Add retry” on HEAD",
  ],
] as const)("titles %j", (operation, title) => {
  expect(
    operationTitle(repositoryOperation({ branch: "topic", ...operation })),
  ).toBe(title);
});

it.each([
  [
    { kind: "merge", mergedBranch: "main" },
    "continue",
    "Merged main into topic",
  ],
  [
    { kind: "merge", mergedBranch: "main" },
    "abort",
    "Aborted merging main into topic",
  ],
  [
    { kind: "rebase", onto: { name: "origin/main", commit: commitId } },
    "continue",
    "Rebased topic onto origin/main",
  ],
  [
    { kind: "cherry-pick", subject: "Add retry" },
    "skip",
    "Skipped “Add retry” on topic",
  ],
  [
    { kind: "cherry-pick", progress: { current: 3, total: 3 } },
    "continue",
    "Cherry-picked 3 commits onto topic",
  ],
] as const)("reports %j after %s", (operation, action, title) => {
  expect(
    operationFinished(
      repositoryOperation({ branch: "topic", ...operation }),
      action,
    ),
  ).toBe(title);
});

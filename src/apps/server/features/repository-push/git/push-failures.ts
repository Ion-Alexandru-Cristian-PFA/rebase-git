import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import type {
  PushRejected,
  PushRejectedReason,
} from "#contracts/repository-push/repository-push.contract.ts";
import type { GitCommandOutput } from "#server/adapters/local-git/git-commands.ts";
import {
  rejectionFromGit,
  remoteProblem,
} from "#server/repository/git-rejection.ts";

export function pushError(
  reason: PushRejectedReason,
  detail: string,
): PushRejected {
  return { _tag: "PushRejected", reason, detail: detail.slice(0, 2_048) };
}

export function pushRefStatus(stdout: string, destinationRef: string) {
  for (const line of stdout.split("\n")) {
    const [flag, refs, summary] = line.split("\t");
    if (
      flag !== undefined &&
      summary !== undefined &&
      refs?.endsWith(`:${destinationRef}`)
    )
      return { flag, summary };
  }
  return undefined;
}

export function classifyPushFailure(
  output: GitCommandOutput,
  destinationRef: string,
) {
  const status = pushRefStatus(output.stdout, destinationRef);
  const remoteMessages = output.stderr
    .split("\n")
    .filter((line) => line.startsWith("remote:"))
    .map((line) => line.slice("remote:".length).trim())
    .filter((line) => line.length > 0);
  if (status?.flag === "!") {
    if (status.summary.includes("(stale info)"))
      return pushError(
        "LeaseRejected",
        "The remote branch moved since the reviewed tip.",
      );
    if (/\((non-fast-forward|fetch first)\)/.test(status.summary))
      return pushError(
        "NonFastForward",
        "The remote branch has commits the local branch lacks.",
      );
    if (status.summary.includes("[remote rejected]"))
      return pushError(
        "HookDeclined",
        [status.summary, ...remoteMessages].join("\n"),
      );
    return repositoryRejected("GitFailed", status.summary);
  }
  const stderr = output.stderr.trim();
  const rejection = rejectionFromGit(stderr);
  if (rejection.reason !== "GitFailed") return rejection;
  const problem = remoteProblem(stderr);
  if (problem !== undefined) return pushError(problem, stderr);
  if (status === undefined && /failed to push some refs/.test(stderr))
    return pushError(
      "HookDeclined",
      stderr.replace(/^error: failed to push some refs.*$/m, "").trim() ||
        stderr,
    );
  return repositoryRejected("GitFailed", stderr || "Git rejected the push.");
}

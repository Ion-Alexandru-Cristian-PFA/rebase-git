import type {
  OperationAction,
  OperationKind,
  PlanAction,
  RepositoryOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { OperationRecoveryState } from "#web/features/operation-recovery/use-operation-recovery.ts";

const labels: Record<OperationKind, string> = {
  idle: "Git operation",
  merge: "Merge",
  squash: "Squash",
  rebase: "Rebase",
  "cherry-pick": "Cherry-pick",
  revert: "Revert",
  am: "Patch application",
  unknown: "Unknown Git operation",
};

export function operationKindLabel(kind: OperationKind) {
  return labels[kind];
}

export function operationFinished(
  operation: RepositoryOperation,
  action: OperationAction,
) {
  const { kind, steps, onto, mergedBranch, commit, progress } = operation;
  const branch = operation.branch ?? "HEAD";
  const picked = operationCommit(operation) ?? "a commit";
  if (action === "abort") {
    const title = operationTitle(operation);
    return `Aborted ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
  }
  if (action === "skip") return `Skipped ${picked} on ${branch}`;
  const applied =
    progress !== null && progress.total > 1
      ? `${progress.total} commits`
      : picked;
  switch (kind) {
    case "merge":
      return `Merged ${mergedBranch ?? commit?.slice(0, 8) ?? "a commit"} into ${branch}`;
    case "squash":
      return `Squashed ${mergedBranch ?? picked} into ${branch}`;
    case "rebase":
      if (onto !== null) return `Rebased ${branch} onto ${onto.name}`;
      return steps === null
        ? `Rebased ${branch}`
        : rewrite(steps).completed(branch);
    case "cherry-pick":
      return operation.stagesOnly
        ? `Staged changes from ${applied} on ${branch}`
        : `Cherry-picked ${applied} onto ${branch}`;
    case "revert":
      return operation.stagesOnly
        ? `Staged revert of ${applied} on ${branch}`
        : `Reverted ${applied} on ${branch}`;
    case "am":
      return `Applied ${operationCommit(operation) ?? "a patch"} to ${branch}`;
    default:
      return `${labels[kind]} completed`;
  }
}

export function operationTitle(operation: RepositoryOperation) {
  const { kind, steps, onto, mergedBranch, commit } = operation;
  const branch = operation.branch ?? "HEAD";
  const picked = operationCommit(operation) ?? "a commit";
  switch (kind) {
    case "merge":
      return `Merging ${mergedBranch ?? commit?.slice(0, 8) ?? "a commit"} into ${branch}`;
    case "squash":
      return `Squashing ${mergedBranch ?? picked} into ${branch}`;
    case "rebase":
      if (onto !== null) return `Rebasing ${branch} onto ${onto.name}`;
      return steps === null
        ? `Rebasing ${branch}`
        : rewrite(steps).running(branch);
    case "cherry-pick":
      return `Cherry-picking ${picked} onto ${branch}`;
    case "revert":
      return `Reverting ${picked} on ${branch}`;
    case "am":
      return `Applying ${operationCommit(operation) ?? "a patch"} to ${branch}`;
    default:
      return labels[kind];
  }
}

export function operationCommit({ commit, subject }: RepositoryOperation) {
  return subject === null ? commit?.slice(0, 8) : quotedSubject(subject);
}

function conflictedFiles(count: number) {
  return `${count} ${count === 1 ? "file" : "files"} with conflicts`;
}

export function pausedLabel({
  kind,
  conflicts,
}: {
  readonly kind: RepositoryOperation["kind"];
  readonly conflicts: number;
}) {
  return `${operationKindLabel(kind)}${conflicts ? ` · ${conflictedFiles(conflicts)}` : " paused"}`;
}

export function operationHeading(state: OperationRecoveryState) {
  const { operation } = state;
  if (!state.connected)
    return {
      title: labels[operation?.kind ?? "unknown"],
      status: "Connection lost",
    };
  if (operation === null) return { title: "Checking Git state…" };
  const title = operationTitle(operation);
  if (state.busy) return { title, status: "Working…" };
  if (state.checking) return { title, status: "Checking…" };
  const { progress, phase, actions, unresolvedPaths } = operation;
  const step =
    progress !== null && progress.total > 1
      ? ` · ${progress.current}/${progress.total}`
      : "";
  const ready = actions.some(
    ({ action, enabled }) => action === "continue" && enabled,
  );
  const status =
    phase === "edit"
      ? "Edit commit"
      : phase === "empty"
        ? "Nothing to commit"
        : unresolvedPaths.length > 0
          ? conflictedFiles(unresolvedPaths.length)
          : ready
            ? "Ready to continue"
            : "Paused";
  return { title, status: `${status}${step}` };
}

export function rewrite(
  plan: readonly {
    readonly commit: string;
    readonly action: PlanAction;
    readonly subject?: string;
  }[],
  subject?: string,
) {
  const named = (step: (typeof plan)[number]) =>
    subject ??
    (step.subject ? quotedSubject(step.subject) : step.commit.slice(0, 8));
  const changes = plan.filter((step) => step.action !== "pick");
  const [base] = plan;
  const [first] = changes;
  if (first && changes.every((step) => step.action === "drop")) {
    const target =
      changes.length === 1 ? named(first) : `${changes.length} commits`;
    return {
      verb: "Dropping",
      target,
      running: (branch: string) => `Dropping ${target} from ${branch}`,
      completed: (branch: string) => `Dropped ${target} from ${branch}`,
    };
  }
  if (first?.action === "reword" && changes.length === 1) {
    const target = named(first);
    return {
      verb: "Rewording",
      target,
      running: (branch: string) => `Rewording ${target} on ${branch}`,
      completed: (branch: string) => `Reworded ${target} on ${branch}`,
    };
  }
  if (
    base &&
    first &&
    changes.every(
      (step, index) =>
        (step.action === "squash" || step.action === "fixup") &&
        step === plan[index + 1],
    )
  ) {
    const target = named(base);
    return {
      verb: "Squashing into",
      target,
      running: (branch: string) => `Squashing into ${target} on ${branch}`,
      completed: (branch: string) => `Squashed into ${target} on ${branch}`,
    };
  }
  const target =
    plan.length === 1
      ? `commit ${base?.commit.slice(0, 8)}`
      : `${plan.length} commits`;
  return {
    verb: "Rewriting",
    target,
    running: (branch: string) => `Rewriting ${target} of ${branch}`,
    completed: (branch: string) => `Rewrote history on ${branch}`,
  };
}

const longestSubject = 72;

export function quotedSubject(subject: string) {
  const letters = [...subject];
  return letters.length > longestSubject
    ? `“${letters.slice(0, longestSubject).join("").trimEnd()}…”`
    : `“${subject}”`;
}

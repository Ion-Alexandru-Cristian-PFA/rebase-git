import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  OperationKind,
  PlanAction,
  RebaseStep,
  RepositoryOperation,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { amendReason } from "#server/repository/amend-record.ts";
import {
  isStaged,
  newFilesLeftOut,
  operationFilesLeftOut,
  stagedSequenceStep,
  stagesOnly,
  statusPath,
  submodulesDuringMerge,
  unstagedPaths,
} from "#server/repository/operation-files.ts";
import {
  inBatches,
  inspect,
  inspectionFailed,
  operationFileStamp,
  unlessMissing,
} from "#server/repository/operation-inspection.ts";
import {
  readBranchAt,
  readOnto,
  readSubject,
} from "#server/repository/operation-names.ts";

const maximumMetadataBytes = 2 * 1024 * 1024;
const completesOneCommit: ReadonlySet<OperationKind> = new Set([
  "merge",
  "cherry-pick",
  "revert",
  "am",
]);

const recordsMessage: ReadonlySet<OperationKind> = new Set([
  "merge",
  "cherry-pick",
  "revert",
  "rebase",
]);
const maximumMessage = 28_000;

export interface GitDirectories {
  readonly gitDirectory: string;
  readonly commonDirectory: string;
}

const metadataNames = [
  "HEAD",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "MERGE_MSG",
  "SQUASH_MSG",
  "MERGE_AUTOSTASH",
  "AUTO_MERGE",
  "rebase-merge/head-name",
  "rebase-merge/onto",
  "rebase-merge/orig-head",
  "rebase-merge/msgnum",
  "rebase-merge/end",
  "rebase-merge/stopped-sha",
  "rebase-merge/amend",
  "rebase-merge/autostash",
  "rebase-merge/done",
  "rebase-merge/git-rebase-todo",
  "rebase-apply/rebasing",
  "rebase-apply/applying",
  "rebase-apply/next",
  "rebase-apply/last",
  "rebase-apply/original-commit",
  "rebase-apply/head-name",
  "rebase-apply/onto",
  "rebase-apply/orig-head",
  "rebase-apply/autostash",
  "sequencer/head",
  "sequencer/todo",
  "sequencer/opts",
] as const;
const refNames = [
  "HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "AUTO_MERGE",
] as const satisfies readonly (typeof metadataNames)[number][];
export type Metadata = Record<(typeof metadataNames)[number], string | null>;

interface OperationStamps {
  readonly rebaseMerge: string | null;
  readonly rebaseApply: string | null;
  readonly sequencer: string | null;
}

const idleWorktree = {
  head: null,
  index: null,
  staged: [],
  unresolved: [],
  status: [],
  submodules: new Map<string, string>(),
  worktree: [],
};

export type OperationGate = Pick<
  RepositoryOperation,
  "kind" | "phase" | "lock"
>;

export async function readOperationGate(
  git: GitCommandRunner,
  worktreePath: string,
  directories: GitDirectories,
): Promise<OperationGate> {
  const { kind, phase, lock } = await readOperationState(
    git,
    worktreePath,
    directories,
  );
  return { kind, phase, lock };
}

export async function readRepositoryOperation(
  git: GitCommandRunner,
  worktreePath: string,
  directories: GitDirectories,
) {
  const {
    values,
    metadata,
    stamps,
    lock,
    status,
    unresolvedPaths,
    kind,
    phase,
    stopped,
    edit,
    leftOut,
  } = await readOperationState(git, worktreePath, directories);
  const worktree =
    status === null
      ? idleWorktree
      : await stampWorktree(worktreePath, directories.gitDirectory, status);
  const leftovers =
    edit && stopped !== null && worktree.head !== stopped
      ? await newFilesLeftOut(git, worktreePath, worktree.head, stopped)
      : (leftOut ??
        (phase === "ready" && recordsFiles(kind, metadata)
          ? await operationFilesLeftOut(git, worktreePath, metadata, worktree)
          : []));
  const reason =
    phase === "empty"
      ? (lockedReason(lock) ?? "Nothing to commit")
      : (blockedReason(
          kind,
          lock,
          unresolvedPaths.length,
          edit,
          worktree.status.some(isStaged),
          unstagedPaths(worktree).length,
          leftovers.length,
        ) ??
        (await amendReason(
          directories.gitDirectory,
          async () => worktree.head,
        )));
  const branch = branchName(
    metadata["rebase-merge/head-name"] ??
      metadata["rebase-apply/head-name"] ??
      metadata.HEAD,
  );
  const commit = operationCommit(kind, metadata);
  const [subject, mergedBranch, onto] = await Promise.all([
    kind === "idle" || commit === null
      ? null
      : readSubject(git, worktreePath, commit),
    (kind === "merge" || kind === "squash") && commit !== null
      ? (mergedBranchName(kind === "merge" ? metadata.MERGE_MSG : null) ??
        readBranchAt(git, worktreePath, commit, branch))
      : null,
    kind === "rebase"
      ? readOnto(git, worktreePath, {
          branch,
          onto: metadata["rebase-merge/onto"] ?? metadata["rebase-apply/onto"],
          original:
            metadata["rebase-merge/orig-head"] ??
            metadata["rebase-apply/orig-head"],
        })
      : null,
  ]);
  const steps = kind === "rebase" ? rebaseSteps(metadata) : null;
  const progress =
    stepProgress(steps) ??
    operationProgress(metadata) ??
    (await sequenceProgress(git, worktreePath, metadata, worktree.head));
  return {
    kind,
    phase,
    actions: availableActions(kind, metadata, stamps, edit, lock, reason),
    unresolvedPaths,
    lock,
    revision: digest({
      values,
      stamps,
      lock,
      worktree: { ...worktree, submodules: [...worktree.submodules] },
      leftovers,
    }),
    staged: digest({ values, head: worktree.head, staged: worktree.staged }),
    stagesOnly:
      (kind === "cherry-pick" || kind === "revert") && stagesOnly(metadata),
    autostash:
      kind !== "idle" &&
      (metadata["rebase-merge/autostash"] ??
        metadata["rebase-apply/autostash"] ??
        metadata.MERGE_AUTOSTASH) !== null,
    origin:
      metadata["rebase-merge/orig-head"]?.trim() ??
      metadata["rebase-apply/orig-head"]?.trim() ??
      metadata["sequencer/head"]?.trim() ??
      worktree.head,
    editing: edit && worktree.head === stopped ? stopped : null,
    branch,
    commit,
    subject,
    message:
      phase === "conflicts" || phase === "ready"
        ? preparedMessage(kind, metadata, steps)
        : null,
    mergedBranch,
    onto,
    progress,
    steps,
  } satisfies RepositoryOperation;
}

async function readOperationState(
  git: GitCommandRunner,
  worktreePath: string,
  directories: GitDirectories,
) {
  const entries = new Set(
    (await unlessMissing(
      readdir(directories.gitDirectory),
      "Could not read Git metadata.",
    )) ?? [],
  );
  const { values, metadata, stamps } = await readOperationMetadata(
    directories.gitDirectory,
    entries,
    entries.has("reftable") ? await readReftableRefs(git, worktreePath) : {},
  );
  const lock = await readGitLock(directories, entries);
  const candidate = identifyOperation(metadata, stamps);
  const status =
    candidate === "idle"
      ? null
      : await readWorktreeStatus(
          git,
          worktreePath,
          metadata.AUTO_MERGE !== null,
        );
  const unresolvedPaths = [...new Set(status?.unresolved)].sort();
  const kind =
    candidate === "squash" && unresolvedPaths.length === 0 ? "idle" : candidate;
  const stopped = metadata["rebase-merge/amend"]?.trim() ?? null;
  const edit =
    kind === "rebase" && stopped !== null && unresolvedPaths.length === 0;
  const nothingStaged =
    status !== null &&
    unresolvedPaths.length === 0 &&
    !stagesOnly(metadata) &&
    (metadata.CHERRY_PICK_HEAD ?? metadata.REVERT_HEAD) !== null &&
    !status.status.some(isStaged);
  const leftOut = nothingStaged
    ? await operationFilesLeftOut(git, worktreePath, metadata, status)
    : null;
  const phase: RepositoryOperation["phase"] =
    leftOut?.length === 0
      ? "empty"
      : operationPhase(kind, unresolvedPaths.length, edit);
  return {
    values,
    metadata,
    stamps,
    lock,
    status,
    unresolvedPaths,
    kind,
    phase,
    stopped,
    edit,
    leftOut,
  };
}

async function readOperationMetadata(
  gitDirectory: string,
  entries: ReadonlySet<string>,
  refs: Partial<Metadata>,
) {
  const present = (name: string) => entries.has(name.split("/")[0] ?? name);
  const values = await Promise.all(
    metadataNames.map((name) => {
      const ref = refs[name];
      if (ref !== undefined) return ref;
      return present(name) ? readOperationFile(gitDirectory, name) : null;
    }),
  );
  const metadata = Object.fromEntries(
    metadataNames.map((name, index) => [name, values[index] ?? null]),
  ) as Metadata;
  const stamp = (name: string) =>
    present(name) ? operationFileStamp(gitDirectory, name) : null;
  const [rebaseMerge, rebaseApply, sequencer] = await Promise.all([
    stamp("rebase-merge"),
    stamp("rebase-apply"),
    stamp("sequencer"),
  ]);
  const stamps: OperationStamps = { rebaseMerge, rebaseApply, sequencer };
  return { values, metadata, stamps };
}

async function readReftableRefs(
  git: GitCommandRunner,
  worktreePath: string,
): Promise<Partial<Metadata>> {
  const [branch, objects] = await Promise.all([
    inspect(git, worktreePath, ["symbolic-ref", "--quiet", "HEAD"], {
      exitCodes: [0, 1],
    }),
    inspect(git, worktreePath, [
      "for-each-ref",
      "--include-root-refs",
      "--format=%(refname) %(objectname)",
      ...refNames,
    ]),
  ]);
  const listed = new Map(
    objects.split("\n").map((line) => line.split(" ") as [string, string]),
  );
  const refs = refNames.map((name) => [name, listed.get(name) ?? null]);
  return {
    ...Object.fromEntries(refs),
    ...(branch === "" ? {} : { HEAD: `ref: ${branch}` }),
  };
}

async function readGitLock(
  { commonDirectory }: GitDirectories,
  entries: ReadonlySet<string>,
) {
  if (entries.has("index.lock")) return "index.lock";
  if ((await operationFileStamp(commonDirectory, "packed-refs.lock")) !== null)
    return "packed-refs.lock";
  return null;
}

function operationPhase(
  kind: OperationKind,
  unresolved: number,
  edit: boolean,
): RepositoryOperation["phase"] {
  if (kind === "idle") return "idle";
  if (kind === "unknown") return "blocked";
  if (unresolved) return "conflicts";
  return edit ? "edit" : "ready";
}

async function readWorktreeStatus(
  git: GitCommandRunner,
  worktreePath: string,
  merging: boolean,
) {
  return parseWorktreeStatus(
    await inspect(
      git,
      worktreePath,
      [
        "status",
        "--porcelain=v2",
        "--branch",
        "--no-ahead-behind",
        "--no-renames",
        "-z",
        "--untracked-files=no",
      ],
      submodulesDuringMerge(merging),
    ),
  );
}

async function stampWorktree(
  worktreePath: string,
  gitDirectory: string,
  parsed: WorktreeStatus,
) {
  const index = await operationFileStamp(gitDirectory, "index");
  const worktree = await inBatches(parsed.status.map(statusPath), (path) =>
    operationFileStamp(worktreePath, path),
  );
  return { ...parsed, index, worktree };
}

export type WorktreeStatus = ReturnType<typeof parseWorktreeStatus>;

export function parseWorktreeStatus(output: string) {
  let head: string | null = null;
  const unresolved: string[] = [];
  const status: string[] = [];
  const staged: string[] = [];
  const submodules = new Map<string, string>();
  for (const record of output.split("\0")) {
    if (record.startsWith("# branch.oid ")) {
      const oid = record.slice("# branch.oid ".length);
      head = oid === "(initial)" ? null : oid;
      continue;
    }
    const fields = record.split(" ");
    const pathField = { "1": 8, u: 10 }[fields[0] ?? ""];
    if (pathField === undefined) continue;
    const path = fields.slice(pathField).join(" ");
    const [, changes = "", submodule = ""] = fields;
    status.push(`${changes.replaceAll(".", " ")} ${path}`);
    if (submodule.startsWith("S")) submodules.set(path, submodule);
    if (fields[0] === "u") unresolved.push(path);
    else if (!changes.startsWith("."))
      staged.push(`${fields[4]} ${fields[7]} ${path}`);
  }
  return { head, unresolved, status, staged, submodules };
}

function recordsFiles(kind: OperationKind, metadata: Metadata) {
  return (
    completesOneCommit.has(kind) ||
    (kind === "rebase" &&
      (metadata["rebase-merge/stopped-sha"] ??
        metadata["rebase-apply/original-commit"]) !== null)
  );
}

function identifyOperation(
  metadata: Metadata,
  stamps: OperationStamps,
): OperationKind {
  if (stamps.rebaseMerge !== null) return "rebase";
  if (stamps.rebaseApply !== null) {
    if (metadata["rebase-apply/rebasing"] !== null) return "rebase";
    if (metadata["rebase-apply/applying"] !== null) return "am";
    return "unknown";
  }
  if (metadata.MERGE_HEAD !== null) return "merge";
  if (metadata.CHERRY_PICK_HEAD !== null) return "cherry-pick";
  if (metadata.REVERT_HEAD !== null) return "revert";
  const todo = metadata["sequencer/todo"]?.trimStart();
  if (todo?.startsWith("pick ")) return "cherry-pick";
  if (todo?.startsWith("revert ")) return "revert";
  if (stamps.sequencer !== null) return "unknown";
  return metadata.SQUASH_MSG === null ? "idle" : "squash";
}

function lockedReason(lock: string | null) {
  return lock === null
    ? null
    : "Git is using this worktree. Check again when it finishes.";
}

function blockedReason(
  kind: OperationKind,
  lock: string | null,
  unresolved: number,
  edit: boolean,
  staged: boolean,
  unstaged: number,
  leftovers: number,
) {
  const locked = lockedReason(lock);
  if (locked !== null) return locked;
  if (unresolved)
    return `Resolve and stage ${unresolved} ${unresolved === 1 ? "file" : "files"} to continue.`;
  if (edit && (staged || unstaged > 0 || leftovers > 0))
    return "Commit or amend your changes before continuing the rebase.";
  if (kind === "rebase" && (unstaged > 0 || leftovers > 0))
    return "Stage your changes before continuing the rebase.";
  if (leftovers > 0) {
    const source = kind === "am" ? "patch" : kind;
    return leftovers === 1
      ? `1 file from the ${source} has unstaged changes. Stage them to continue.`
      : `${leftovers} files from the ${source} have unstaged changes. Stage them to continue.`;
  }
  return null;
}

function availableActions(
  kind: OperationKind,
  metadata: Metadata,
  stamps: OperationStamps,
  edit: boolean,
  lock: string | null,
  reason: string | null,
): RepositoryOperation["actions"][number][] {
  if (kind === "idle" || kind === "unknown") return [];
  const unlocked = {
    enabled: lock === null,
    reason: lock === null ? null : reason,
  };
  if (kind === "squash") return [{ action: "abort", ...unlocked }];
  const skippable =
    kind !== "merge" &&
    !edit &&
    !stagesOnly(metadata) &&
    (kind !== "rebase" ||
      metadata["rebase-merge/stopped-sha"] !== null ||
      stamps.rebaseApply !== null);
  return [
    { action: "continue", enabled: reason === null, reason },
    ...(skippable ? [{ action: "skip" as const, ...unlocked }] : []),
    { action: "abort", ...unlocked },
  ];
}

function operationCommit(kind: OperationKind, metadata: Metadata) {
  const commit =
    kind === "merge"
      ? metadata.MERGE_HEAD?.split("\n")[0]
      : kind === "squash"
        ? /^commit ([0-9a-f]+)$/m.exec(metadata.SQUASH_MSG ?? "")?.[1]
        : (metadata["rebase-merge/stopped-sha"] ??
          metadata["rebase-apply/original-commit"] ??
          metadata.CHERRY_PICK_HEAD ??
          metadata.REVERT_HEAD ??
          stagedSequenceStep(metadata).commit);
  return commit?.trim() ?? null;
}

function branchName(headName: string | null) {
  return headName?.includes("refs/heads/")
    ? headName
        .trim()
        .replace(/^ref: /, "")
        .replace(/^refs\/heads\//, "")
    : null;
}

function preparedMessage(
  kind: OperationKind,
  metadata: Metadata,
  steps: readonly RebaseStep[] | null,
) {
  const text = metadata.MERGE_MSG;
  const step = steps?.findLast(({ done }) => done)?.action;
  if (
    text === null ||
    !recordsMessage.has(kind) ||
    stagesOnly(metadata) ||
    step === "squash" ||
    step === "fixup"
  )
    return null;
  const written = text
    .replaceAll("\r\n", "\n")
    .replace(/^[^\w\s]+ -+ >8 -+$[\s\S]*/m, "");
  const conflicts = [...written.matchAll(/^[^\w\s]+ Conflicts:$/gm)].at(-1);
  const message = written.slice(0, conflicts?.index).trim();
  return message === "" || message.length > maximumMessage ? null : message;
}

function mergedBranchName(message: string | null) {
  return (
    /^Merge (?:remote-tracking )?branch '([^']+)'(?! of )/.exec(
      message ?? "",
    )?.[1] ?? null
  );
}

const planActions: Readonly<Record<string, PlanAction>> = {
  pick: "pick",
  p: "pick",
  reword: "reword",
  r: "reword",
  edit: "edit",
  e: "edit",
  squash: "squash",
  s: "squash",
  fixup: "fixup",
  f: "fixup",
  drop: "drop",
  d: "drop",
};

function rebaseSteps(metadata: Metadata): RebaseStep[] | null {
  const steps: RebaseStep[] = [];
  for (const [text, done] of [
    [metadata["rebase-merge/done"], true],
    [metadata["rebase-merge/git-rebase-todo"], false],
  ] as const)
    for (const line of (text ?? "").split("\n")) {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      const match = /^(\w+)\s+([0-9a-f]{40,64})(?:\s+(.*))?$/.exec(trimmed);
      const action =
        match?.[1] === undefined ? undefined : planActions[match[1]];
      if (match === null || action === undefined) return null;
      steps.push({
        commit: match[2] ?? "",
        action,
        subject: (match[3] ?? "").replace(/^#\s*/, ""),
        done,
      });
    }
  return steps.length === 0 ? null : steps;
}

function stepProgress(steps: readonly RebaseStep[] | null) {
  const current = steps?.filter((step) => step.done).length ?? 0;
  return steps === null || current === 0
    ? null
    : { current, total: steps.length };
}

function operationProgress(metadata: Metadata) {
  const current = Number(
    metadata["rebase-merge/msgnum"] ?? metadata["rebase-apply/next"],
  );
  const total = Number(
    metadata["rebase-merge/end"] ?? metadata["rebase-apply/last"],
  );
  return Number.isSafeInteger(current) &&
    Number.isSafeInteger(total) &&
    current > 0 &&
    total >= current
    ? { current, total }
    : null;
}

async function sequenceProgress(
  git: GitCommandRunner,
  worktreePath: string,
  metadata: Metadata,
  head: string | null,
) {
  const start = metadata["sequencer/head"]?.trim();
  const remaining = (metadata["sequencer/todo"] ?? "")
    .split("\n")
    .filter((line) => /^(pick|revert|p|r)\s/.test(line)).length;
  if (
    start === undefined ||
    head === null ||
    remaining === 0 ||
    stagesOnly(metadata)
  )
    return null;
  const output = await inspect(git, worktreePath, [
    "rev-list",
    "--count",
    `${start}..${head}`,
  ]);
  const done = Number(output.trim());
  return Number.isSafeInteger(done)
    ? { current: done + 1, total: done + remaining }
    : null;
}

async function readOperationFile(directory: string, name: string) {
  const path = join(directory, name);
  const detail = `Could not read Git metadata: ${name}.`;
  const info = await unlessMissing(stat(path), detail);
  if (info === null) return null;
  if (info.size > maximumMetadataBytes) throw inspectionFailed(detail);
  return unlessMissing(readFile(path, "utf8"), detail);
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

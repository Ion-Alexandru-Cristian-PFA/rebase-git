import { z } from "zod";
import { ObjectId, RefName } from "#contracts/git/git-values.contract.ts";
import type { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import {
  maximumMessage,
  PlanAction,
  type PlanStep,
  RebaseStep,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import {
  RepositoryHead,
  type RepositoryRefs,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";

export const maximumPlanCommits = 1_000;

const PlanRow = RebaseStep.omit({ done: true }).extend({ merge: z.boolean() });
export type PlanRow = Readonly<z.infer<typeof PlanRow>>;

const PlanEdit = z.object({
  text: z.string(),
  covers: z.array(ObjectId).readonly(),
});
export type PlanEdits = Readonly<Record<string, z.infer<typeof PlanEdit>>>;

const RebasePlanTarget = z.object({
  id: z.uuid(),
  head: RepositoryHead,
  ref: RefName.nullable(),
  commit: ObjectId,
  from: z.boolean(),
  preset: z
    .object({ action: PlanAction, commits: z.array(ObjectId).readonly() })
    .exactOptional(),
  draft: z
    .object({
      onto: ObjectId,
      rows: z.array(PlanRow).min(1).max(maximumPlanCommits).readonly(),
      edits: z.record(ObjectId, PlanEdit),
    })
    .exactOptional(),
});
export type RebasePlanTarget = Readonly<z.infer<typeof RebasePlanTarget>>;
export type RebasePlanRequest = Omit<RebasePlanTarget, "id" | "head" | "draft">;

export type PlanMessages = Readonly<Record<string, string | undefined>>;

export type PlanHistory = Pick<RepositoryHistory, "ask"> | undefined;

export type LoadedPlan =
  | { readonly _tag: "Loading" }
  | {
      readonly _tag: "Unavailable";
      readonly text: string;
      readonly failed?: boolean;
    }
  | {
      readonly _tag: "Ready";
      readonly onto: string;
      readonly rows: readonly PlanRow[];
    };

export function isRebasePlanTarget(input: unknown): input is RebasePlanTarget {
  return RebasePlanTarget.safeParse(input).success;
}

export function editedPlanQuestion(input: unknown) {
  return isRebasePlanTarget(input) && input.draft
    ? "Discard this plan?"
    : undefined;
}

export function planMismatch(
  target: RebasePlanTarget,
  head: RepositoryHead,
  refs: RepositoryRefs,
) {
  if (
    target.head.branch !== head.branch ||
    (target.draft !== undefined && target.head.commit !== head.commit)
  )
    return "HEAD changed";
  if (target.ref === null) return;
  const matches = ({
    name,
    target: commit,
  }: {
    name: string;
    target?: string | undefined;
  }) => name === target.ref && commit === target.commit;
  if (
    !refs.branches.some(matches) &&
    !refs.tags.some(matches) &&
    !refs.remoteBranches.some(
      (branch) =>
        `${branch.remote}/${branch.name}` === target.ref &&
        branch.target === target.commit,
    )
  )
    return `${target.ref} changed`;
}

export async function loadPlan(
  history: PlanHistory,
  head: string,
  target: RebasePlanRequest,
): Promise<LoadedPlan> {
  if (history === undefined) return { _tag: "Loading" };
  const onto = target.from
    ? (await history.ask({ _tag: "Commits", oids: [target.commit] }))[0]
        ?.parents[0]
    : target.commit;
  if (onto === undefined)
    return {
      _tag: "Unavailable",
      text: "The first commit of the history can't be rebased.",
    };
  const range = await history.ask({ _tag: "Range", head, onto });
  if (range === undefined)
    return { _tag: "Unavailable", text: "These commits aren't loaded yet." };
  if (range.count > range.moving.length || range.count > maximumPlanCommits)
    return {
      _tag: "Unavailable",
      text: `Plans hold up to ${maximumPlanCommits} commits.`,
    };
  if (range.count === 0)
    return { _tag: "Unavailable", text: "There are no commits to rebase." };
  const commits = await history.ask({ _tag: "Commits", oids: range.moving });
  const { preset } = target;
  const rows = planRows(commits).map((row) =>
    preset?.commits.includes(row.commit) && !row.merge
      ? { ...row, action: preset.action }
      : row,
  );
  return { _tag: "Ready", onto, rows };
}

export function planRows(
  commits: readonly RepositoryCommit[],
): readonly PlanRow[] {
  const replay = newestFirst(commits)
    .reverse()
    .map(
      (commit): PlanRow => ({
        commit: commit.oid,
        subject: commit.subject,
        action: commit.parents.length > 1 ? "drop" : "pick",
        merge: commit.parents.length > 1,
      }),
    );
  for (const row of [...replay]) {
    const match = /^(fixup|squash)! (?:(?:fixup|squash|amend)! )*(.+)$/.exec(
      row.subject,
    );
    const wanted = match?.[2];
    if (match === null || wanted === undefined) continue;
    const from = replay.indexOf(row);
    const older = replay
      .slice(0, from)
      .filter(({ merge, action }) => !merge && !folds(action));
    const exact = older.filter(({ subject }) => subject === wanted);
    const [receiver, ...others] =
      exact.length > 0
        ? exact
        : older.filter(({ subject }) => subject.startsWith(wanted));
    if (receiver === undefined || others.length > 0) continue;
    const target = replay.indexOf(receiver);
    replay.splice(from, 1);
    let at = target + 1;
    while (at < replay.length && folds(replay[at]?.action)) at += 1;
    replay.splice(at, 0, { ...row, action: match[1] as PlanAction });
  }
  return replay.reverse();
}

export interface PlanRange {
  readonly first: number;
  readonly last: number;
}

function foldBase(rows: readonly PlanRow[], { first, last }: PlanRange) {
  if (rows.slice(last + 1).some(({ action }) => isFoldTarget(action)))
    return undefined;
  const base = rows.slice(first, last + 1).findLastIndex(({ merge }) => !merge);
  return base < 0 ? undefined : first + base;
}

function isFoldTarget(action: PlanAction) {
  return action !== "drop" && !folds(action);
}

export function foldsFromAbove(rows: readonly PlanRow[], index: number) {
  const above = rows
    .slice(0, index)
    .findLast(({ action }) => action !== "drop")?.action;
  return (
    above !== undefined &&
    folds(above) &&
    rows.slice(index).some(({ action }) => isFoldTarget(action))
  );
}

export function rangeFoldTarget(rows: readonly PlanRow[], range: PlanRange) {
  if (range.first === range.last) return undefined;
  const base = foldBase(rows, range);
  return base === undefined
    ? rows.slice(range.last + 1).find(({ action }) => isFoldTarget(action))
    : rows[base];
}

export function foldReceiver(rows: readonly PlanRow[], index: number) {
  return rows.findIndex(
    ({ action }, at) => at >= index && isFoldTarget(action),
  );
}

export function changedRows(
  rows: readonly PlanRow[],
  range: PlanRange,
  action: PlanAction,
) {
  const base = folds(action) ? foldBase(rows, range) : undefined;
  return rows.filter(
    ({ merge }, index) =>
      index >= range.first && index <= range.last && !merge && index !== base,
  ).length;
}

export function setAction(
  rows: readonly PlanRow[],
  range: PlanRange,
  action: PlanAction,
): readonly PlanRow[] {
  const base = folds(action) ? foldBase(rows, range) : undefined;
  const next = rows.map((row, index) => {
    if (index < range.first || index > range.last || row.merge) return row;
    const chosen =
      index !== base ? action : isFoldTarget(row.action) ? row.action : "pick";
    return row.action === chosen ? row : { ...row, action: chosen };
  });
  return next.some((row, index) => row !== rows[index]) ? next : rows;
}

export function keepEditedMessages(
  before: readonly PlanRow[],
  after: readonly PlanRow[],
  edits: PlanEdits,
): readonly PlanRow[] {
  if (after === before) return before;
  const receivers = new Set(
    [...messageSources(before).keys()].flatMap((index) => {
      const row = before[index];
      return row?.action === "pick" && edits[row.commit] !== undefined
        ? [row.commit]
        : [];
    }),
  );
  const owners = messageSources(after);
  return after.map((row, index) =>
    row.action === "pick" && receivers.has(row.commit) && !owners.has(index)
      ? { ...row, action: "reword" }
      : row,
  );
}

export function moveRows(
  rows: readonly PlanRow[],
  { first, last }: PlanRange,
  to: number,
): readonly PlanRow[] {
  const moved = rows.slice(first, last + 1);
  if (
    to === first ||
    to < 0 ||
    to + moved.length > rows.length ||
    moved.length === 0 ||
    moved.some((row) => row.merge)
  )
    return rows;
  const next = rows.toSpliced(first, moved.length);
  next.splice(to, 0, ...moved);
  return next;
}

function planFolds(rows: readonly PlanRow[]) {
  const targets: (number | undefined)[] = [];
  const sources = new Map<number, string[]>();
  let next: number | undefined;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row === undefined) continue;
    targets[index] = next;
    if (row.action === "squash" && next !== undefined) {
      const owner = sources.get(next) ?? [rows[next]?.commit ?? ""];
      owner.push(row.commit);
      sources.set(next, owner);
    }
    if (!isFoldTarget(row.action)) continue;
    next = index;
    if (row.action === "reword") sources.set(index, [row.commit]);
  }
  return { targets, sources };
}

export function messageSources(rows: readonly PlanRow[]) {
  return planFolds(rows).sources;
}

export function planMessage(
  sources: readonly string[],
  edits: PlanEdits,
  originals: ReadonlyMap<string, string>,
) {
  const covered = new Set<string>();
  for (const oid of sources)
    if (!covered.has(oid))
      for (const other of edits[oid]?.covers ?? [])
        if (other !== oid) covered.add(other);
  const parts = sources
    .filter((oid) => !covered.has(oid))
    .map((oid) => edits[oid]?.text ?? originals.get(oid)?.trim());
  if (parts.includes(undefined)) return undefined;
  return parts.length === 1
    ? parts[0]
    : parts
        .map((part, index) => (index === 0 ? part?.trimEnd() : part?.trim()))
        .join("\n\n");
}

export function messageOwner(rows: readonly PlanRow[], index: number) {
  const row = rows[index];
  if (row === undefined || row.action === "drop") return undefined;
  const { targets, sources } = planFolds(rows);
  const owner = folds(row.action) ? targets[index] : index;
  return owner !== undefined && sources.has(owner) ? owner : undefined;
}

export interface PlanProblem {
  readonly index: number;
  readonly text: string;
  readonly tooLong?: boolean;
}

export function planProblem(
  rows: readonly PlanRow[],
  messages: PlanMessages,
): PlanProblem | undefined {
  const { targets, sources: owners } = planFolds(rows);
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row === undefined) continue;
    if (folds(row.action) && targets[index] === undefined)
      return { index, text: `Nothing older to ${row.action} into.` };
    if (
      owners.has(index) &&
      messages[row.commit]?.split("\n")[0]?.trim() === ""
    )
      return {
        index,
        text: `Enter a subject for ${row.commit.slice(0, 8)}.`,
      };
    const over =
      (owners.has(index) ? (messages[row.commit]?.trim().length ?? 0) : 0) -
      maximumMessage;
    if (over > 0)
      return {
        index,
        text: `Shorten the message for ${row.commit.slice(0, 8)} by ${over.toLocaleString()} ${over === 1 ? "character" : "characters"}.`,
        tooLong: true,
      };
  }
  return undefined;
}

export function planSteps(
  rows: readonly PlanRow[],
  messages: PlanMessages,
): PlanStep[] {
  const owners = messageSources(rows);
  return rows
    .map((row, index) => ({
      commit: row.commit,
      action: row.action,
      merge: row.merge,
      message: owners.has(index)
        ? (messages[row.commit]?.trim() ?? null)
        : null,
    }))
    .filter((step) => !step.merge)
    .map(({ merge: _, ...step }) => step)
    .reverse();
}

export function planCount(rows: readonly PlanRow[]) {
  return rows.filter((row) => row.action !== "drop" && !folds(row.action))
    .length;
}

export function folds(action: PlanAction | undefined) {
  return action === "squash" || action === "fixup";
}

function newestFirst(commits: readonly RepositoryCommit[]) {
  const inRange = new Map(commits.map((commit) => [commit.oid, commit]));
  const children = new Map<string, number>();
  for (const commit of commits)
    for (const parent of commit.parents)
      if (inRange.has(parent))
        children.set(parent, (children.get(parent) ?? 0) + 1);
  const ready = commits.filter((commit) => !children.has(commit.oid));
  const ordered: RepositoryCommit[] = [];
  while (ready.length > 0) {
    const commit = ready.shift();
    if (commit === undefined) break;
    ordered.push(commit);
    for (const parent of commit.parents) {
      const left = (children.get(parent) ?? 0) - 1;
      children.set(parent, left);
      const next = inRange.get(parent);
      if (left === 0 && next !== undefined) ready.push(next);
    }
  }
  return ordered;
}

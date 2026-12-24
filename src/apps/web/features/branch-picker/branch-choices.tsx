import {
  IconCheck,
  IconCloud,
  IconFolder,
  IconGitBranch,
} from "@tabler/icons-react";
import type {
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { refNameFrom } from "#web/features/refs/ref-kinds.ts";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";

export const shownBranches = 100;

export interface BranchChoice {
  readonly id: string;
  readonly target: Exclude<RepositoryRefTarget, { readonly _tag: "Tag" }>;
  readonly worktree?: string;
}

export function isCurrent(
  { target }: BranchChoice,
  active: string | undefined,
) {
  return target._tag === "LocalBranch" && target.name === active;
}

export function branchChoices(
  refs: RepositoryRefs,
  worktreePath: string,
  active: string | undefined,
): readonly BranchChoice[] {
  const local = refs.branches.map(
    ({ name, worktreePath: checkedOut }): BranchChoice => ({
      id: name,
      target: { _tag: "LocalBranch", name },
      ...(checkedOut === undefined || checkedOut === worktreePath
        ? {}
        : { worktree: worktreeName(checkedOut) }),
    }),
  );
  const upstreams = new Map(
    refs.branches.map(({ name, upstream }) => [name, upstream?.name]),
  );
  const opensLocal = (id: string, name: string) =>
    upstreams.has(name) && (upstreams.get(name) ?? id) === id;
  return [
    ...local.filter((choice) => isCurrent(choice, active)),
    ...local.filter((choice) => !isCurrent(choice, active)),
    ...remoteChoices({
      remoteBranches: refs.remoteBranches.filter(
        ({ name, remote }) => !opensLocal(`${remote}/${name}`, name),
      ),
    }),
  ];
}

export function searchBranches(
  refs: RepositoryRefs,
  worktreePath: string,
  active: string | undefined,
  query: string,
): readonly BranchChoice[] {
  const matches = refMatcher(query);
  const exact = refNameFrom(query);
  const choices = branchChoices(refs, worktreePath, active);
  const remote = remoteBranchNamed(refs, exact);
  const opened = choices.some(({ id }) => id === exact)
    ? exact
    : (remote?.name ?? exact);
  const isExact = ({ id, target }: BranchChoice) =>
    id === opened && (id === exact || target._tag === "LocalBranch");
  return choices
    .filter((choice) => matches(choice.id) || isExact(choice))
    .sort((left, right) => Number(isExact(right)) - Number(isExact(left)));
}

export function checkoutTarget(
  refs: RepositoryRefs,
  { target }: BranchChoice,
  query: string,
): BranchChoice["target"] {
  const remote = remoteBranchNamed(refs, refNameFrom(query));
  return target._tag === "LocalBranch" && target.name === remote?.name
    ? { _tag: "RemoteBranch", name: remote.name, remote: remote.remote }
    : target;
}

function remoteBranchNamed({ remoteBranches }: RepositoryRefs, name: string) {
  return remoteBranches.find(
    (branch) => `${branch.remote}/${branch.name}` === name,
  );
}

export function refMatcher(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return (name: string) => {
    const lowered = name.toLowerCase();
    return words.every((word) => lowered.includes(word));
  };
}

export function remoteChoices({
  remoteBranches,
}: Pick<RepositoryRefs, "remoteBranches">): readonly BranchChoice[] {
  return remoteBranches.map(({ name, remote }) => ({
    id: `${remote}/${name}`,
    target: { _tag: "RemoteBranch", name, remote },
  }));
}

export function branchOptionClass(highlighted: boolean) {
  return `flex min-h-8 w-full shrink-0 cursor-default items-center gap-2 rounded-control px-2 py-1 text-left text-body outline-none disabled:opacity-50 ${highlighted ? "bg-accent text-foreground" : "text-foreground/80 hover:bg-accent/60"}`;
}

export function BranchChoiceLabel({
  choice,
  current,
}: {
  readonly choice: BranchChoice;
  readonly current: boolean;
}) {
  const Icon = current
    ? IconCheck
    : choice.target._tag === "RemoteBranch"
      ? IconCloud
      : IconGitBranch;
  return (
    <>
      <Icon
        aria-hidden="true"
        className={`size-3.5 shrink-0 ${current ? "" : "text-muted-foreground"}`}
      />
      <span className="min-w-0 flex-1 wrap-anywhere">{choice.id}</span>
      {choice.worktree === undefined ? null : (
        <span className="flex min-w-0 max-w-2/5 items-center gap-1 text-meta text-muted-foreground">
          <IconFolder aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{choice.worktree}</span>
        </span>
      )}
    </>
  );
}

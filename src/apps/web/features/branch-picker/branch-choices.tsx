import { IconCheck, IconCloud, IconFolder } from "@tabler/icons-react";
import type { ReactNode } from "react";
import type {
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { refNameFrom } from "#web/features/refs/ref-kinds.ts";
import {
  worktreeName,
  worktreeNames,
} from "#web/features/worktrees/worktree-draft.ts";
import { cn } from "#web/lib/utils.ts";

export const shownBranches = 100;

export interface BranchChoice {
  readonly id: string;
  readonly target: Exclude<RepositoryRefTarget, { readonly _tag: "Tag" }>;
  readonly tip: string | undefined;
  readonly worktree?: string;
  readonly worktreePath?: string;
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
  everyRemote = false,
): readonly BranchChoice[] {
  const folders = worktreeNames(refs.worktrees);
  const local = refs.branches.map(
    ({ name, target: tip, worktreePath: checkedOut }): BranchChoice => ({
      id: name,
      target: { _tag: "LocalBranch", name },
      tip,
      ...(checkedOut === undefined || checkedOut === worktreePath
        ? {}
        : {
            worktree: folders.get(checkedOut) ?? worktreeName(checkedOut),
            worktreePath: checkedOut,
          }),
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
        ({ name, remote }) =>
          everyRemote || !opensLocal(`${remote}/${name}`, name),
      ),
    }),
  ];
}

export function searchBranches(
  refs: RepositoryRefs,
  choices: readonly BranchChoice[],
  query: string,
): readonly BranchChoice[] {
  const matches = refMatcher(query);
  const exact = refNameFrom(query);
  const opened = openedBranch(refs, choices, exact);
  const isExact = ({ id, target }: BranchChoice) =>
    id === opened && (id === exact || target._tag === "LocalBranch");
  const start = query.trim().toLowerCase();
  const rank = (choice: BranchChoice) => {
    if (isExact(choice)) return 2;
    const name = choice.id.toLowerCase();
    return name.startsWith(start) || name.includes(`/${start}`) ? 1 : 0;
  };
  return choices
    .filter((choice) => matches(choice.id) || isExact(choice))
    .sort((left, right) => rank(right) - rank(left));
}

export function openedBranch(
  refs: RepositoryRefs,
  choices: readonly BranchChoice[],
  name: string,
) {
  return choices.some(({ id }) => id === name)
    ? name
    : (remoteBranchNamed(refs, name)?.name ?? name);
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
  return remoteBranches.map(({ name, remote, target: tip }) => ({
    id: `${remote}/${name}`,
    target: { _tag: "RemoteBranch", name, remote },
    tip,
  }));
}

export function branchOptionClass(highlighted: boolean) {
  return `relative flex min-h-7 w-full shrink-0 cursor-default items-center gap-2 rounded-control px-2 py-1 text-left text-body outline-none disabled:text-(--disabled) ${highlighted ? "menu-selected" : ""}`;
}

export function BranchChoiceLabel({
  age,
  choice,
  current,
  moved,
}: {
  readonly age?: ReactNode;
  readonly moved?: string | undefined;
  readonly choice: BranchChoice;
  readonly current: boolean;
}) {
  return (
    <>
      <span aria-hidden="true" className="size-3.5 shrink-0 [&>svg]:size-full">
        {current ? (
          <IconCheck />
        ) : choice.target._tag === "RemoteBranch" ? (
          <IconCloud className="text-muted-foreground" />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 wrap-anywhere">{choice.id}</span>
      {moved === undefined ? null : (
        <span className="min-w-0 max-w-2/5 text-right text-meta wrap-anywhere text-muted-foreground">
          {moved}
        </span>
      )}
      {choice.worktree === undefined || moved !== undefined ? null : (
        <span className="flex min-w-0 max-w-2/5 items-center gap-1 text-meta text-muted-foreground">
          <IconFolder aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{choice.worktree}</span>
        </span>
      )}
      {age === undefined || moved !== undefined ? null : (
        <span
          className={cn(
            "shrink-0 text-right text-meta text-muted-foreground tabular-nums",
            choice.worktree !== undefined && "min-w-16",
          )}
        >
          {age}
        </span>
      )}
    </>
  );
}

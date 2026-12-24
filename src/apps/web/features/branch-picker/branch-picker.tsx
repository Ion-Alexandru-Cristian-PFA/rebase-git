import {
  IconCheck,
  IconCircleFilled,
  IconCloud,
  IconFolder,
  IconGitBranch,
  IconPlus,
  IconSearch,
  IconSelector,
} from "@tabler/icons-react";
import { type KeyboardEvent, useId, useState } from "react";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import type {
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { Input } from "#web/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#web/components/ui/popover.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  useCurrentBranch,
  useOperationInProgress,
} from "#web/features/operation-recovery/use-operation.ts";
import {
  refFailureMessages,
  refNameProblem,
  unbornProblem,
} from "#web/features/refs/ref-kinds.ts";
import {
  activeHead,
  headLabel,
  isUnborn,
  type RefActivation,
  resolveRefActivation,
  revisionName,
  useRefActivation,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { RepositoryLabel } from "#web/features/repository-catalog/repository-badge.tsx";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

const shownBranches = 100;

export function BranchPicker({
  repositoryName,
  minWidth,
}: {
  readonly repositoryName: string;
  readonly minWidth: string;
}) {
  const [open, setOpen] = useState(false);
  const scope = useRepositoryScope();
  const repositoryRefs = useScopedRepositoryRefs();
  const { refs } = repositoryRefs;
  const activation = useRefActivation(repositoryRefs);
  const worktreePath = scope?.worktreePath ?? "";
  const head = refs === undefined ? undefined : activeHead(refs, worktreePath);
  const { name: branch, rebasing } = useCurrentBranch();
  const current =
    head === undefined
      ? ""
      : (branch ?? headLabel(head));
  const { checkingOut } = activation;
  const busy = checkingOut !== undefined;
  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next && !busy)}>
      <PopoverTrigger
        aria-busy={busy}
        aria-disabled={busy || undefined}
        aria-label={
          busy
            ? `Switching to ${revisionName(checkingOut)}`
            : `Branch ${current}${rebasing ? ", rebasing" : ""}`
        }
        className="flex h-10 max-w-[min(25rem,100%-2.5rem)] shrink-[99] items-center gap-2.5 overflow-hidden rounded-control px-2.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-60 aria-expanded:bg-accent"
        disabled={refs === undefined}
        style={{ minWidth: `min(${minWidth}, 40%)` }}
      >
        <IconGitBranch
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-badge leading-4 text-muted-foreground">
            <RepositoryLabel label={repositoryName} />
          </span>
          <span className="flex min-w-0 items-baseline gap-1.5 text-body leading-4">
            <span className="truncate font-semibold">
              {busy ? revisionName(checkingOut) : current}
            </span>
            {rebasing && !busy ? (
              <span className="shrink-0 text-badge text-warning">rebasing</span>
            ) : null}
          </span>
        </span>
        {busy ? (
          <IconCircleFilled
            aria-hidden="true"
            className="size-2 shrink-0 text-warning"
          />
        ) : (
          <IconSelector
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Branches"
        className="w-[min(26rem,90vw)] p-1"
      >
        {refs === undefined ? null : (
          <BranchList
            activation={activation}
            onClose={() => setOpen(false)}
            refs={refs}
            startPoint={head?.commit}
            worktreePath={worktreePath}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

interface BranchChoice {
  readonly id: string;
  readonly target: Exclude<RepositoryRefTarget, { readonly _tag: "Tag" }>;
  readonly worktree?: string;
}

function BranchList({
  activation,
  onClose,
  refs,
  startPoint,
  worktreePath,
}: {
  readonly activation: RefActivation;
  readonly onClose: () => void;
  readonly refs: RepositoryRefs;
  readonly startPoint: string | undefined;
  readonly worktreePath: string;
}) {
  const id = useId();
  const errorToast = useErrorToast();
  const create = useCommand(RepositoryBranchesApi.create);
  const blocked = useOperationInProgress();
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const text = query.trim();
  const newName = text.replaceAll(/\s+/g, "-");
  const needle = newName.toLowerCase();
  const active = useCurrentBranch().name;
  const branches = branchChoices(refs, worktreePath, active);
  const remote = refs.remoteBranches.find(
    ({ name, remote }) => `${remote}/${name}` === newName,
  );
  const opensRemote = ({ id, target }: BranchChoice) =>
    target._tag === "LocalBranch" &&
    id === remote?.name &&
    !branches.some((choice) => choice.id === newName);
  const matches = branches
    .filter(
      (choice) =>
        choice.id.toLowerCase().includes(needle) || opensRemote(choice),
    )
    .sort(
      (left, right) =>
        Number(right.id === newName) - Number(left.id === newName),
    );
  const choices = matches.slice(0, shownBranches);
  const exists =
    remote !== undefined || refs.branches.some(({ name }) => name === newName);
  const unborn = isUnborn(startPoint);
  const missing = text !== "" && !exists;
  const creatable = missing && startPoint !== undefined && !unborn;
  const problem = creatable
    ? refNameProblem("branch", newName, refs.branches)
    : missing && unborn
      ? unbornProblem
      : undefined;
  const canSwitch = ({ target }: BranchChoice) =>
    !activation.offline(target) &&
    (blocked === undefined ||
      resolveRefActivation(refs, worktreePath, target)._tag !== "Checkout");
  const canCreate =
    creatable &&
    problem === undefined &&
    blocked === undefined &&
    create.canRun;
  const count = choices.length + (creatable ? 1 : 0);
  const highlighted = Math.min(highlightedIndex, Math.max(count - 1, 0));
  const optionId = (index: number) => `${id}-${index}`;
  const createBranch = async () => {
    if (startPoint === undefined || !canCreate) return;
    onClose();
    const created = await create.run({ name: newName, startPoint });
    if (created._tag === "Ok")
      activation.select({ _tag: "LocalBranch", name: newName });
    else
      errorToast.failure("createBranch", created, refFailureMessages(newName));
  };
  const activate = (index: number) => {
    const choice = choices[index];
    if (choice === undefined) {
      void createBranch();
      return;
    }
    if (!canSwitch(choice)) return;
    activation.select(choice.target);
    onClose();
  };
  const move = (offset: number) => {
    const next = Math.max(0, Math.min(count - 1, highlighted + offset));
    setHighlightedIndex(next);
    document
      .getElementById(optionId(next))
      ?.scrollIntoView({ block: "nearest" });
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "Enter") activate(highlighted);
    else return;
    event.preventDefault();
  };
  const optionClass = (index: number) =>
    `flex h-8 w-full shrink-0 cursor-default items-center gap-2 rounded-control px-2 text-left text-body outline-none disabled:opacity-50 ${index === highlighted ? "bg-accent text-foreground" : "text-foreground/80 hover:bg-accent/60"}`;
  return (
    <div className="flex flex-col gap-1">
      <div className="relative p-1">
        <IconSearch
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-activedescendant={
            count === 0 ? undefined : optionId(highlighted)
          }
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          aria-expanded="true"
          aria-label="Find or create a branch"
          autoComplete="off"
          autoFocus
          className="h-7 pl-7 text-control sm:h-7"
          onChange={(event) => {
            setQuery(event.target.value);
            setHighlightedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Find or create a branch"
          role="combobox"
          spellCheck={false}
          value={query}
        />
      </div>
      <div
        aria-label="Branches"
        className="flex max-h-80 flex-col gap-0.5 overflow-y-auto"
        id={`${id}-list`}
        role="listbox"
      >
        {choices.map((choice, index) => (
          <button
            aria-current={isCurrent(choice, active) || undefined}
            aria-selected={index === highlighted}
            className={optionClass(index)}
            disabled={!canSwitch(choice)}
            id={optionId(index)}
            key={`${choice.target._tag}:${choice.id}`}
            onClick={() => activate(index)}
            role="option"
            tabIndex={-1}
            type="button"
          >
            <ChoiceIcon choice={choice} current={isCurrent(choice, active)} />
            <span className="min-w-0 flex-1 truncate">{choice.id}</span>
            {choice.worktree === undefined ? null : (
              <span className="flex min-w-0 max-w-2/5 items-center gap-1 text-meta text-muted-foreground">
                <IconFolder aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="truncate">{choice.worktree}</span>
              </span>
            )}
          </button>
        ))}
        {creatable ? (
          <button
            aria-describedby={
              problem === undefined ? undefined : `${id}-problem`
            }
            aria-selected={choices.length === highlighted}
            className={optionClass(choices.length)}
            disabled={!canCreate}
            id={optionId(choices.length)}
            onClick={() => activate(choices.length)}
            role="option"
            tabIndex={-1}
            type="button"
          >
            <IconPlus aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
              Create <strong className="font-semibold">{newName}</strong>
            </span>
          </button>
        ) : null}
      </div>
      {problem === undefined ? null : (
        <p
          className="px-2 pb-1 text-meta wrap-anywhere text-destructive"
          id={`${id}-problem`}
          role="status"
        >
          {problem}
        </p>
      )}
      {create.canRun ? null : (
        <p className="px-2 pb-1 text-meta text-muted-foreground" role="status">
          Reconnect to switch branches.
        </p>
      )}
      {blocked === undefined || !create.canRun ? null : (
        <p className="px-2 pb-1 text-meta text-muted-foreground" role="status">
          {blocked}. Finish or abort it to switch branches.
        </p>
      )}
      {matches.length > shownBranches ? (
        <p className="px-2 pb-1 text-meta text-muted-foreground">
          {(matches.length - shownBranches).toLocaleString()} more, type to
          narrow
        </p>
      ) : null}
    </div>
  );
}

function ChoiceIcon({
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
    <Icon
      aria-hidden="true"
      className={`size-3.5 shrink-0 ${current ? "" : "text-muted-foreground"}`}
    />
  );
}

function isCurrent({ target }: BranchChoice, active: string | undefined) {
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
    ...refs.remoteBranches
      .filter(({ name, remote }) => !opensLocal(`${remote}/${name}`, name))
      .map(
        ({ name, remote }): BranchChoice => ({
          id: `${remote}/${name}`,
          target: { _tag: "RemoteBranch", name, remote },
        }),
      ),
  ];
}

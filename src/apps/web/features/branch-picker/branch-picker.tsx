import {
  IconCircleFilled,
  IconGitBranch,
  IconPlus,
  IconSearch,
  IconSelector,
} from "@tabler/icons-react";
import { type KeyboardEvent, useId, useMemo, useRef, useState } from "react";
import { RepositoryBranchesApi } from "#contracts/repository-refs/repository-branches.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import { Input } from "#web/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#web/components/ui/popover.tsx";
import {
  type BranchChoice,
  BranchChoiceLabel,
  branchChoices,
  branchOptionClass,
  checkoutTarget,
  isCurrent,
  searchBranches,
  shownBranches,
} from "#web/features/branch-picker/branch-choices.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  useCurrentBranch,
  useOperationInProgress,
} from "#web/features/operation-recovery/use-operation.ts";
import {
  type RefActivation,
  useRefActivation,
} from "#web/features/refs/ref-activation.ts";
import {
  refFailureMessages,
  refNameFrom,
  refNameProblem,
  type StartPoint,
  unbornProblem,
} from "#web/features/refs/ref-kinds.ts";
import {
  activeHead,
  headLabel,
  headStartPoint,
  resolveRefActivation,
  revisionName,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { RepositoryLabel } from "#web/features/repository-catalog/repository-badge.tsx";
import {
  ShortcutKeys,
  shortcutAria,
  useShortcut,
} from "#web/features/shortcuts/shortcuts.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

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
  const current = head === undefined ? "" : (branch ?? headLabel(head));
  const { checkingOut } = activation;
  const busy = checkingOut !== undefined;
  const trigger = useRef<HTMLButtonElement>(null);
  useShortcut("switchBranch", trigger);
  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next && !busy)}>
      <PopoverTrigger
        aria-busy={busy}
        aria-disabled={busy || undefined}
        aria-keyshortcuts={shortcutAria("switchBranch")}
        aria-label={
          busy
            ? `Switching to ${revisionName(checkingOut)}`
            : `Branch ${current}${rebasing ? ", rebasing" : ""}`
        }
        className="flex h-10 max-w-[min(25rem,100%-2.5rem)] shrink-[99] items-center gap-2.5 overflow-hidden rounded-control px-2.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-60 aria-expanded:bg-accent"
        disabled={refs === undefined}
        ref={trigger}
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
        <ShortcutKeys
          className="hidden @min-[64rem]/workspace:inline"
          name="switchBranch"
        />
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
        className="w-max max-w-[90vw] p-1"
      >
        {refs === undefined ? null : (
          <BranchList
            activation={activation}
            onClose={() => setOpen(false)}
            refs={refs}
            start={headStartPoint(head)}
            worktreePath={worktreePath}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function BranchList({
  activation,
  onClose,
  refs,
  start,
  worktreePath,
}: {
  readonly activation: RefActivation;
  readonly onClose: () => void;
  readonly refs: RepositoryRefs;
  readonly start: StartPoint | undefined;
  readonly worktreePath: string;
}) {
  const id = useId();
  const errorToast = useErrorToast();
  const create = useCommand(RepositoryBranchesApi.create);
  const blocked = useOperationInProgress();
  const [query, setQuery] = useState("");
  const [chosenIndex, setChosenIndex] = useState<number>();
  const newName = refNameFrom(query);
  const active = useCurrentBranch().name;
  const longestName = useMemo(
    () =>
      Math.max(
        ...branchChoices(refs, worktreePath, active).map(({ id }) => id.length),
        0,
      ),
    [active, refs, worktreePath],
  );
  const matches = searchBranches(refs, worktreePath, active, query);
  const choices = matches.slice(0, shownBranches);
  const exists =
    refs.branches.some(({ name }) => name === newName) ||
    refs.remoteBranches.some(
      ({ name, remote }) => `${remote}/${name}` === newName,
    );
  const missing = newName !== "" && !exists;
  const nameProblem = !missing
    ? undefined
    : start === undefined
      ? unbornProblem
      : refNameProblem("branch", newName, refs.branches);
  const searching = nameProblem !== undefined && choices.length > 0;
  const problem = searching ? undefined : nameProblem;
  const creatable = missing && start !== undefined && !searching;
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
  const highlighted = Math.min(
    chosenIndex ?? (choices.length === 0 ? -1 : 0),
    count - 1,
  );
  const optionId = (index: number) => `${id}-${index}`;
  const createBranch = async () => {
    if (start === undefined || !canCreate) return;
    onClose();
    const created = await create.run({
      name: newName,
      startPoint: start.oid,
    });
    errorToast.failure("createBranch", created, refFailureMessages(newName));
    if (created._tag === "Ok")
      activation.select({ _tag: "LocalBranch", name: newName });
  };
  const activate = (index: number) => {
    const choice = choices[index];
    if (choice === undefined) {
      void createBranch();
      return;
    }
    if (!canSwitch(choice)) return;
    activation.select(checkoutTarget(refs, choice, query));
    onClose();
  };
  const move = (offset: number) => {
    const next = Math.max(0, Math.min(count - 1, highlighted + offset));
    setChosenIndex(next);
    document
      .getElementById(optionId(next))
      ?.scrollIntoView({ block: "nearest" });
  };
  const confirm = () => {
    if (highlighted < 0) move(1);
    else activate(highlighted);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "Enter") {
      if (!event.repeat) confirm();
    } else return;
    event.preventDefault();
  };
  const optionClass = (index: number) =>
    branchOptionClass(index === highlighted);
  return (
    <div
      className="flex max-w-full flex-col gap-1 text-body"
      style={{ width: `clamp(26rem, ${longestName}ch, 40rem)` }}
    >
      <div className="relative p-1">
        <IconSearch
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-activedescendant={
            highlighted < 0 ? undefined : optionId(highlighted)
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
            setChosenIndex(undefined);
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
            <BranchChoiceLabel
              choice={choice}
              current={isCurrent(choice, active)}
            />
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
            <span className="min-w-0 wrap-anywhere">
              Create <strong className="font-semibold">{newName}</strong> from{" "}
              {start?.label}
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

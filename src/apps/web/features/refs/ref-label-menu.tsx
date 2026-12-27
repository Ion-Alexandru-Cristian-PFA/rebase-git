import { type ReactElement, useRef } from "react";
import type { RepositoryRefTarget } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  ActionMenuItems,
  replaceRuns,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import { useOperationInProgress } from "#web/features/operation-recovery/use-operation.ts";
import { usePullRequests } from "#web/features/pull-requests/pull-requests.tsx";
import type { RebaseActions } from "#web/features/rebase/rebase-actions.ts";
import { refActions } from "#web/features/refs/ref-actions.ts";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import { useScopedRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import { usePull } from "#web/features/remote-sync/use-pull.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export interface RefOperations {
  readonly compare: Pick<CompareActions, "actionFor">;
  readonly merge: MergeActions;
  readonly rebase: Pick<RebaseActions, "actionFor" | "inspect">;
  readonly reset: Pick<ResetActions, "actionFor">;
}

const ignored = () => undefined;

export function RefLabelMenu({
  target,
  operations,
  children,
}: {
  readonly target: RepositoryRefTarget;
  readonly operations: RefOperations;
  readonly children: ReactElement;
}) {
  const acted = useRef(false);
  const trigger = useRef<HTMLDivElement>(null);
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) return;
        acted.current = false;
        operations.merge.inspect(target);
        operations.rebase.inspect(target);
      }}
    >
      <ContextMenuTrigger
        ref={trigger}
        onContextMenu={(event) => event.stopPropagation()}
        render={children}
      />
      <ContextMenuContent
        className="w-max min-w-64 max-w-md"
        finalFocus={() =>
          acted.current
            ? false
            : (trigger.current?.closest<HTMLElement>("[role=grid]") ?? true)
        }
      >
        <RefLabelActions
          target={target}
          operations={operations}
          onRun={() => {
            acted.current = true;
          }}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function RefLabelActions({
  target,
  operations,
  onRun,
}: {
  readonly target: RepositoryRefTarget;
  readonly operations: RefOperations;
  readonly onRun: () => void;
}) {
  const scope = useRepositoryScope();
  const { refs } = useScopedRepositoryRefs();
  const checkoutBlocked = useOperationInProgress();
  const pullRequests = usePullRequests();
  const pull = usePull();
  if (scope === undefined || refs === undefined) return null;
  const upstream =
    target._tag === "LocalBranch"
      ? refs.branches.find(({ name }) => name === target.name)?.upstream
      : undefined;
  const actions = replaceRuns(
    refActions(
      {
        id: target.name,
        name: target.name,
        target,
        ...(upstream === undefined ? {} : { upstream }),
      },
      refs,
      {
        activeWorktreePath: scope.worktreePath,
        writable: scope.writable,
        checkoutBlocked,
      },
      {
        checkout: ignored,
        toggleHistory: ignored,
        compare: operations.compare.actionFor,
        merge: operations.merge.actionFor,
        rebase: operations.rebase.actionFor,
        reset: operations.reset.actionFor,
        showReflog: ignored,
        pullRequests: (branch) => pullRequests.actionsFor(branch),
        pull: pull.allowed
          ? { pulling: pull.pulling, run: ignored }
          : undefined,
        push: { pushing: false, run: ignored },
        pushTags: { pushing: false, run: ignored },
        settle: ignored,
        copyNames: ignored,
        worktrees: {
          open: ignored,
          ask: ignored,
          remove: ignored,
          unlock: ignored,
        },
        editing: {
          draft: ignored,
          startRename: ignored,
          startUpstream: ignored,
          deletion: { request: ignored },
        },
      },
    ),
    (action) => () =>
      refIntents.emit({ _tag: "RunRefAction", target, id: action.id }),
  );
  return <ActionMenuItems actions={actions} keys={false} onRun={onRun} />;
}

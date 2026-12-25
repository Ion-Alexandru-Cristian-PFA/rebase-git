import { skipToken } from "@tanstack/react-query";
import { type RefObject, useEffect, useRef, useState } from "react";
import {
  isReflogRef,
  type ReflogRef,
  RepositoryReflogApi,
} from "#contracts/repository-reflog/repository-reflog.contract.ts";
import type {
  RepositoryRefs,
  RepositoryWorktree,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";
import { copyCommitMenu } from "#web/features/clipboard/copy-commit-menu.ts";
import {
  type ErrorToast,
  useErrorToast,
} from "#web/features/notifications/notifications.tsx";
import { ReflogList } from "#web/features/reflog/reflog-list.tsx";
import { type ReflogRow, short } from "#web/features/reflog/reflog-rows.ts";
import { createRefMenu } from "#web/features/refs/ref-actions.ts";
import {
  useActiveHead,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import {
  type RepositoryScope,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

type Head = RepositoryWorktree["head"];

const head: ReflogRef = { _tag: "Head" };

export function ReflogPanel({
  reset,
  onSelectCommit,
  onShowInGraph,
  onOpenDetails,
}: {
  readonly reset?: ResetActions | undefined;
  readonly onSelectCommit?: (oid: string) => void;
  readonly onShowInGraph?: (oid: string) => Promise<void>;
  readonly onOpenDetails?: (oid: string) => void;
}) {
  const scope = useRepositoryScope();
  const feature = usePanelFeature();
  const requested = isReflogRef(feature?.input) ? feature.input : head;
  const [ref, setRef] = useState<ReflogRef>(requested);
  useEffect(() => setRef(requested), [requested]);
  const { refs } = useScopedRepositoryRefs();
  const current = useActiveHead();
  const reflog = useEnvironmentQuery(
    RepositoryReflogApi.read,
    scope === undefined
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          ref,
        },
    { changes: "refs", enabled: feature?.active !== false },
  );
  const errorToast = useErrorToast();
  const region = useRef<HTMLElement>(null);

  const showInGraph = (oid: string) => {
    if (onShowInGraph === undefined) return;
    onShowInGraph(oid).catch((reason: unknown) =>
      errorToast.show(
        "showInGraph",
        reason instanceof Error ? reason.message : undefined,
      ),
    );
  };

  const blocked = otherBranch(ref, refs, current);
  const actionsFor = (row: ReflogRow) =>
    reflogActions(row, {
      scope,
      blocked,
      showInGraph: onShowInGraph === undefined ? undefined : showInGraph,
      openDetails: onOpenDetails,
      reset,
      errorToast,
    });

  return (
    <section
      aria-label="Reflog"
      className="flex h-full min-h-0 flex-col"
      ref={region}
    >
      <ReflogScopes
        current={current}
        onChange={setRef}
        region={region}
        requested={requested}
        selected={ref}
      />
      <ReflogList
        actionsFor={actionsFor}
        entries={reflog.data?.entries}
        onSelect={(oid) => onSelectCommit?.(oid)}
        status={reflog.status}
        truncated={reflog.data?.truncated ?? false}
      />
    </section>
  );
}

function ReflogScopes({
  current,
  requested,
  selected,
  onChange,
  region,
}: {
  readonly current: Head | undefined;
  readonly requested: ReflogRef;
  readonly selected: ReflogRef;
  readonly onChange: (ref: ReflogRef) => void;
  readonly region: RefObject<HTMLElement | null>;
}) {
  const options = [
    head,
    ...(current?.branch === undefined
      ? []
      : [{ _tag: "LocalBranch", name: current.branch } as const]),
    requested,
  ].filter(
    (option, index, all) =>
      all.findIndex((other) => refKey(other) === refKey(option)) === index,
  );
  return (
    <div className="flex h-11 shrink-0 items-center border-border border-b px-3">
      <div
        aria-label="Reflog scope"
        className="flex min-w-0 gap-1"
        role="radiogroup"
      >
        {options.map((option) => (
          <Button
            aria-checked={refKey(option) === refKey(selected)}
            className="min-w-0 aria-checked:bg-sidebar-accent aria-checked:text-sidebar-accent-foreground"
            key={refKey(option)}
            onClick={() => onChange(option)}
            role="radio"
            size="xs"
            variant="ghost"
          >
            <span className="truncate">
              {option._tag === "Head" ? "HEAD" : option.name}
            </span>
          </Button>
        ))}
      </div>
      <ScrollTopButton className="ml-auto" region={region} />
    </div>
  );
}

function otherBranch(
  ref: ReflogRef,
  refs: RepositoryRefs | undefined,
  current: Head | undefined,
) {
  if (ref._tag === "Head" || current?.branch === ref.name) return undefined;
  return refs?.branches.find((branch) => branch.name === ref.name)
    ?.worktreePath === undefined
    ? "Not checked out"
    : "In another worktree";
}

interface CommitActionContext {
  readonly scope: RepositoryScope | undefined;
  readonly blocked: string | undefined;
  readonly showInGraph: ((oid: string) => void) | undefined;
  readonly openDetails: ((oid: string) => void) | undefined;
  readonly reset: ResetActions | undefined;
  readonly errorToast: ErrorToast;
}

function reflogActions(
  row: ReflogRow,
  context: CommitActionContext,
): readonly Action[] {
  const { previousOid } = row;
  const actions = commitActions(row, context, shortcutKeys("openDetails"));
  const [first, ...rest] =
    previousOid === undefined
      ? []
      : commitActions({ oid: previousOid }, context);
  return previousOid === undefined || first === undefined
    ? actions
    : [
        ...actions,
        submenu(
          { id: "previous", label: `Previous commit ${short(previousOid)}` },
          [first, ...rest],
        ),
      ];
}

function commitActions(
  commit: { readonly oid: string; readonly subject?: string },
  context: CommitActionContext,
  detailKeys?: readonly string[],
): readonly Action[] {
  const { scope, blocked, showInGraph, openDetails, errorToast } = context;
  const { oid } = commit;
  const readable = scope?.readable ?? false;
  const reset = context.reset?.actionFor(oid);
  return [
    {
      id: "openDetails",
      label: "Open details",
      ...(detailKeys === undefined ? {} : { keys: detailKeys }),
      enabled: openDetails !== undefined && readable,
      run: () => openDetails?.(oid),
    },
    {
      id: "showInGraph",
      label: "Show in graph",
      enabled: showInGraph !== undefined && readable,
      run: () => showInGraph?.(oid),
    },
    ...(reset === undefined
      ? []
      : [
          blocked === undefined
            ? reset
            : { ...reset, enabled: false, reason: blocked },
        ]),
    createRefMenu(
      oid,
      {
        connected: scope?.connected ?? false,
        writable: scope?.writable ?? false,
      },
      { branchOnly: true },
    ),
    copyCommitMenu(commit, errorToast),
  ].filter((action) => action !== undefined);
}

function refKey(ref: ReflogRef) {
  return ref._tag === "Head" ? "HEAD" : `refs/heads/${ref.name}`;
}

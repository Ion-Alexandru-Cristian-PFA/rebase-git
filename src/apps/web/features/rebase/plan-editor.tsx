import { skipToken } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { RepositoryHead } from "#contracts/repository-refs/repository-refs.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import { MiddleCutName } from "#web/components/ui/middle-cut-name.tsx";
import { MessageFields } from "#web/features/rebase/message-fields.tsx";
import { PlanList } from "#web/features/rebase/plan-list.tsx";
import {
  useChangedFiles,
  useRebaseStart,
} from "#web/features/rebase/rebase-actions.ts";
import {
  editedPlanQuestion,
  keepEditedMessages,
  type LoadedPlan,
  loadPlan,
  messageOwner,
  messageSources,
  moveRows,
  type PlanEdits,
  type PlanHistory,
  type PlanMessages,
  type PlanProblem,
  type PlanRow,
  planCount,
  planMessage,
  planMismatch,
  planProblem,
  planSteps,
  type RebasePlanTarget,
  setAction,
} from "#web/features/rebase/rebase-plan.ts";
import { useScopedRepositoryRefs } from "#web/features/refs/repository-refs.ts";
import {
  isShortcut,
  isTyping,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import type { RepositoryScope } from "#web/platform/query/repository-scope.tsx";

interface PlanVersion {
  readonly rows: readonly PlanRow[];
  readonly edits: PlanEdits;
  readonly fresh: boolean;
  readonly message?: string;
  readonly selected: number;
  readonly anchor: number;
}

export function PlanEditor({
  scope,
  history,
  head,
  target,
  close,
}: {
  readonly scope: RepositoryScope;
  readonly history: PlanHistory;
  readonly head: RepositoryHead;
  readonly target: RebasePlanTarget;
  readonly close: () => void;
}) {
  const feature = usePanelFeature();
  const { refs, restored } = useScopedRepositoryRefs();
  const [initial, setInitial] = useState<LoadedPlan>({ _tag: "Loading" });
  const loaded: LoadedPlan = target.draft
    ? { _tag: "Ready", ...target.draft }
    : initial;
  const rows = loaded._tag === "Ready" ? loaded.rows : [];
  const [selected, setSelected] = useState(0);
  const [anchor, setAnchor] = useState(0);
  const [{ past, future }, setTimeline] = useState<{
    readonly past: readonly PlanVersion[];
    readonly future: readonly PlanVersion[];
  }>({ past: [], future: [] });
  const [cancelling, setCancelling] = useState(false);
  const question = editedPlanQuestion(target);
  const edits: PlanEdits = target.draft?.edits ?? {};
  const root = useRef<HTMLElement>(null);
  const subject = useRef<HTMLInputElement>(null);
  const changes = useChangedFiles(true);
  const changed = changes.count;
  const command = useRebaseStart();
  const undone = target.draft === undefined && initial._tag === "Ready";
  useEffect(() => {
    if (target.draft || undone) return;
    let live = true;
    void loadPlan(history, head.commit, target)
      .catch(
        (): LoadedPlan => ({
          _tag: "Unavailable",
          text: "Couldn't read the commits",
          failed: true,
        }),
      )
      .then((result) => {
        if (!live) return;
        setInitial(result);
        const chosen =
          target.preset?.commits ?? (target.from ? [target.commit] : []);
        if (result._tag !== "Ready") return;
        const marked = result.rows.flatMap(({ commit }, index) =>
          chosen.includes(commit) ? [index] : [],
        );
        setSelected(marked.at(-1) ?? 0);
        setAnchor(marked[0] ?? 0);
      });
    return () => {
      live = false;
    };
  }, [history, head.commit, target, undone]);

  const messages = usePlanMessages(scope, rows, edits);
  const owner = messageOwner(rows, selected);
  const ownerCommit = owner === undefined ? undefined : rows[owner]?.commit;
  const message =
    ownerCommit === undefined ? undefined : messages.values[ownerCommit];
  const mismatch = refs && planMismatch(target, head, refs);
  const mistake = mismatch ? undefined : planProblem(rows, messages.values);
  const problem = mismatch ?? mistake?.text;
  const readOnly = command.submittingPlan || mismatch !== undefined;
  const status = head.branch === undefined ? "Detached HEAD" : command.blocked;
  const waiting =
    restored || !refs || messages.loading || changed === undefined;
  const range = {
    first: Math.min(selected, anchor),
    last: Math.max(selected, anchor),
  };
  const select = (index: number, extend = false) => {
    const next = Math.max(0, Math.min(rows.length - 1, index));
    setSelected(next);
    if (!extend) setAnchor(next);
  };
  const save = (next: readonly PlanRow[], nextEdits = edits, fresh = false) => {
    if (loaded._tag !== "Ready" || readOnly) return;
    const { draft: _, ...plan } = target;
    feature?.dispatch({
      type: "input",
      kind: "rebase",
      input: fresh
        ? plan
        : {
            ...plan,
            head,
            draft: { onto: loaded.onto, rows: next, edits: nextEdits },
          },
    });
  };
  const version = (message?: string): PlanVersion => ({
    rows,
    edits,
    fresh: target.draft === undefined,
    selected,
    anchor,
    ...(message === undefined ? {} : { message }),
  });
  const remember = (message?: string) =>
    setTimeline({ past: [...past, version(message)], future: [] });
  const change = (next: readonly PlanRow[]) => {
    if (next === rows || readOnly) return false;
    remember();
    save(keepEditedMessages(rows, next, edits));
    return true;
  };
  const undo = () => {
    const previous = past.at(-1);
    if (previous === undefined || readOnly) return;
    setTimeline({
      past: past.slice(0, -1),
      future: [version(previous.message), ...future],
    });
    setSelected(previous.selected);
    setAnchor(previous.anchor);
    save(previous.rows, previous.edits, previous.fresh);
  };
  const redo = () => {
    const [next, ...later] = future;
    if (next === undefined || readOnly) return;
    setTimeline({ past: [...past, version(next.message)], future: later });
    setSelected(next.selected);
    setAnchor(next.anchor);
    save(next.rows, next.edits);
  };
  const editMessage = (next: string) => {
    if (owner === undefined || ownerCommit === undefined || readOnly) return;
    if (future.length > 0 || past.at(-1)?.message !== ownerCommit)
      remember(ownerCommit);
    save(rows, {
      ...edits,
      [ownerCommit]: {
        text: next,
        covers: messageSources(rows).get(owner) ?? [],
      },
    });
  };
  const cancel = () => (question === undefined ? close() : setCancelling(true));
  const discarding =
    cancelling && question !== undefined && !command.submittingPlan;
  const start = async () => {
    if (
      loaded._tag !== "Ready" ||
      status !== undefined ||
      waiting ||
      problem ||
      discarding
    )
      return;
    const result = await command.run(head, {
      onto: { ref: target.from ? null : target.ref, commit: loaded.onto },
      stash: (changed ?? 0) > 0,
      plan: planSteps(rows, messages.values),
    });
    if (result !== undefined && result.outcome !== "Stopped") close();
  };

  const showProblem = ({ index, tooLong }: PlanProblem) => {
    flushSync(() => select(index));
    const body = root.current?.querySelector("textarea");
    if (tooLong && body) body.focus();
    else if (subject.current) subject.current.focus();
    else root.current?.querySelector<HTMLElement>("[role=listbox]")?.focus();
  };

  if (loaded._tag !== "Ready")
    return (
      <div className="flex items-center gap-2 p-3 text-meta text-muted-foreground">
        <p>{loaded._tag === "Loading" ? "Loading commits…" : loaded.text}</p>
        {loaded._tag === "Unavailable" && loaded.failed ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              feature?.dispatch({
                type: "input",
                kind: "rebase",
                input: { ...target, id: crypto.randomUUID() },
              })
            }
          >
            Retry
          </Button>
        ) : null}
      </div>
    );
  const before = rows.length;
  const after = planCount(rows);
  return (
    <section
      ref={root}
      aria-label="Rebase plan"
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none [container:plan/size]"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (isShortcut("startPlan", event)) {
          event.preventDefault();
          if (event.repeat) return;
          if (isTyping(event.target))
            event.currentTarget
              .querySelector<HTMLElement>("[role=listbox]")
              ?.focus();
          else void start();
        } else if (isShortcut("undoPlan", event) && !isTyping(event.target)) {
          event.preventDefault();
          if (!event.repeat && !discarding) undo();
        } else if (isShortcut("redoPlan", event) && !isTyping(event.target)) {
          event.preventDefault();
          if (!event.repeat && !discarding) redo();
        } else if (
          event.key === "Escape" &&
          !command.running &&
          event.currentTarget.closest("[data-expanded]") === null &&
          !event.currentTarget.querySelector("[data-popup-open]") &&
          !(event.target instanceof HTMLInputElement) &&
          !(event.target instanceof HTMLTextAreaElement)
        ) {
          event.preventDefault();
          cancel();
        }
      }}
    >
      <header className="flex min-h-10 shrink-0 items-center gap-2 border-border border-b px-3 in-data-lone-tab:pr-12.5 [@container_plan_(height<22rem)]:min-h-8.5">
        <h2 className="flex min-w-0 gap-[0.5ch] text-control font-semibold">
          Rebase <MiddleCutName name={target.head.branch ?? "HEAD"} />
          {target.from ? null : (
            <>
              {" "}
              onto{" "}
              <MiddleCutName name={target.ref ?? target.commit.slice(0, 8)} />
            </>
          )}
        </h2>
        {after === before ? null : (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {before.toLocaleString()} → {commitCount(after)}
          </span>
        )}
      </header>
      <PlanList
        rows={rows}
        selected={selected}
        range={range}
        invalid={mistake?.index}
        subjects={Object.fromEntries(
          Object.entries(messages.values).flatMap(([commit, text]) =>
            edits[commit] === undefined || !text?.split("\n")[0]?.trim()
              ? []
              : [[commit, text.split("\n")[0]]],
          ),
        )}
        disabled={command.running || readOnly}
        undo={past.length > 0 ? undo : undefined}
        redo={future.length > 0 ? redo : undefined}
        select={select}
        selectAll={() => {
          setAnchor(0);
          setSelected(rows.length - 1);
        }}
        move={(moved, to) => {
          if (!change(moveRows(rows, moved, to))) return;
          setSelected(to + selected - moved.first);
          setAnchor(to + anchor - moved.first);
        }}
        apply={(action) => change(setAction(rows, range, action))}
        openMessage={
          ownerCommit === undefined ? undefined : () => subject.current?.focus()
        }
      />
      {ownerCommit === undefined ? null : (
        <section
          aria-label="Message"
          className="flex shrink-0 flex-col gap-2 border-border border-t p-3 [@container_plan_(height<22rem)]:min-h-0 [@container_plan_(height<22rem)]:flex-1 [@container_plan_(height<22rem)]:overflow-y-auto [@container_plan_(height<22rem)]:p-2"
        >
          <MessageFields
            ref={subject}
            message={message}
            readOnly={readOnly}
            onChange={editMessage}
          />
        </section>
      )}
      {discarding ? (
        <Confirmation
          title={question}
          action="Discard"
          onCancel={() => {
            setCancelling(false);
            root.current?.querySelector<HTMLElement>("[role=listbox]")?.focus();
          }}
          onConfirm={close}
          className="shrink-0 border-border border-t px-3 py-2"
        />
      ) : (
        <footer className="flex shrink-0 flex-wrap items-center gap-2 border-border border-t py-2 pr-2 pl-3">
          {problem !== undefined ? (
            <div role="alert" className="text-meta text-destructive">
              {mistake === undefined ? (
                problem
              ) : (
                <button
                  type="button"
                  className="rounded-control text-left outline-none hover:underline focus-ring"
                  onClick={() => showProblem(mistake)}
                >
                  {problem}
                </button>
              )}
            </div>
          ) : null}
          <span
            role="status"
            className="min-w-0 flex-1 truncate text-meta text-muted-foreground"
          >
            {messages.failed
              ? "Couldn't load the commit messages"
              : changes.failed
                ? "Couldn't read changes"
                : status}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {messages.failed || changes.failed ? (
              <Button
                variant="outline"
                onClick={() => {
                  if (messages.failed) messages.retry();
                  if (changes.failed) changes.retry();
                }}
              >
                Retry
              </Button>
            ) : null}
            {command.submittingPlan ? null : (
              <Button variant="ghost" onClick={cancel}>
                Cancel
              </Button>
            )}
            <Button
              aria-keyshortcuts={shortcutAria("startPlan")}
              disabled={
                status !== undefined || waiting || problem !== undefined
              }
              onClick={() => void start()}
            >
              Start rebase
            </Button>
          </div>
        </footer>
      )}
    </section>
  );
}

function commitCount(count: number) {
  return `${count} ${count === 1 ? "commit" : "commits"}`;
}

function usePlanMessages(
  scope: RepositoryScope,
  rows: readonly PlanRow[],
  edits: PlanEdits,
) {
  const sources = messageSources(rows);
  const owners = [...sources.keys()];
  const oids = [...new Set([...sources.values()].flat())].sort();
  const read = useEnvironmentQuery(
    CommitInspectionApi.messages,
    oids.length === 0
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          oids,
        },
    { changes: "none", keepPrevious: true },
  );
  const originals = new Map(
    read.data?.map(({ oid, message }) => [oid, message]),
  );
  const values: PlanMessages = Object.fromEntries(
    owners.map((owner) => {
      const commit = rows[owner]?.commit ?? "";
      return [commit, planMessage(sources.get(owner) ?? [], edits, originals)];
    }),
  );
  const loading = owners.some(
    (owner) => values[rows[owner]?.commit ?? ""] === undefined,
  );
  return {
    values,
    loading,
    failed: loading && read.isError && !read.isFetching,
    retry: () => void read.refetch(),
  };
}

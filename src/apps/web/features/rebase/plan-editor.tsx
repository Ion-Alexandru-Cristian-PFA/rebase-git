import { skipToken } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { CommitInspectionApi } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { RepositoryHead } from "#contracts/repository-refs/repository-refs.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { Confirmation } from "#web/components/ui/confirmation.tsx";
import { MessageFields } from "#web/features/rebase/message-fields.tsx";
import { PlanList } from "#web/features/rebase/plan-list.tsx";
import {
  unpushedCount,
  useChangedFileCount,
  useRebaseStart,
} from "#web/features/rebase/rebase-actions.ts";
import {
  editedPlanQuestion,
  type LoadedPlan,
  loadPlan,
  messageOwner,
  messageSources,
  moveRow,
  type PlanEdits,
  type PlanHistory,
  type PlanMessages,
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
  ShortcutKeys,
  shortcutAria,
} from "#web/features/shortcuts/shortcuts.tsx";
import { usePanelFeature } from "#web/features/workspace-panel/api.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import type { RepositoryScope } from "#web/platform/query/repository-scope.tsx";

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
  const [cancelling, setCancelling] = useState(false);
  const question = editedPlanQuestion(target);
  const edits: PlanEdits = target.draft?.edits ?? {};
  const root = useRef<HTMLElement>(null);
  const subject = useRef<HTMLInputElement>(null);
  const changed = useChangedFileCount(true);
  const command = useRebaseStart();
  useEffect(() => {
    if (target.draft) return;
    let live = true;
    void loadPlan(history, head.commit, target)
      .catch(
        (): LoadedPlan => ({
          _tag: "Unavailable",
          text: "The commits couldn't be read. Close this and try again.",
        }),
      )
      .then((result) => {
        if (live) setInitial(result);
      });
    return () => {
      live = false;
    };
  }, [history, head.commit, target]);

  const messages = usePlanMessages(scope, rows, edits);
  const owner = messageOwner(rows, selected);
  const ownerCommit = owner === undefined ? undefined : rows[owner]?.commit;
  const message =
    ownerCommit === undefined ? undefined : messages.values[ownerCommit];
  const mismatch = refs && planMismatch(target, head, refs);
  const problem = mismatch
    ? { text: mismatch, index: undefined }
    : planProblem(rows, messages.values);
  const readOnly = command.submittingPlan || mismatch !== undefined;
  const status =
    restored || !refs
      ? "Checking history…"
      : head.branch === undefined
        ? "Detached HEAD"
        : (command.blocked ??
          (messages.loading
            ? "Loading messages…"
            : changed === undefined
              ? "Checking changes…"
              : undefined));
  const select = (index: number) =>
    setSelected(Math.max(0, Math.min(rows.length - 1, index)));
  const save = (next: readonly PlanRow[], nextEdits = edits) => {
    if (loaded._tag !== "Ready" || readOnly) return;
    feature?.dispatch({
      type: "input",
      kind: "rebase",
      input: {
        ...target,
        draft: { head, onto: loaded.onto, rows: next, edits: nextEdits },
      },
    });
  };
  const editMessage = (next: string) => {
    if (owner !== undefined && ownerCommit !== undefined)
      save(rows, {
        ...edits,
        [ownerCommit]: {
          text: next,
          covers: messageSources(rows).get(owner) ?? [],
        },
      });
  };
  const discarding =
    cancelling && question !== undefined && !command.submittingPlan;
  const start = async () => {
    if (
      loaded._tag !== "Ready" ||
      status !== undefined ||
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

  if (loaded._tag !== "Ready")
    return (
      <p className="p-3 text-meta text-muted-foreground">
        {loaded._tag === "Loading" ? "Loading commits…" : loaded.text}
      </p>
    );
  const before = rows.filter((row) => !row.merge).length;
  const after = planCount(rows);
  return (
    <section
      ref={root}
      aria-label="Rebase plan"
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (isShortcut("submit", event)) {
          event.preventDefault();
          void start();
        } else if (
          event.key === "Escape" &&
          target.draft === undefined &&
          !command.running &&
          !event.currentTarget.querySelector("[data-popup-open]") &&
          !(event.target instanceof HTMLInputElement) &&
          !(event.target instanceof HTMLTextAreaElement)
        ) {
          event.preventDefault();
          close();
        }
      }}
    >
      <header className="flex min-h-10 shrink-0 items-center gap-2 border-border border-b px-3">
        <h2 className="min-w-0 truncate font-semibold">
          Rebase {commitCount(before)} of {head.branch ?? "HEAD"}
          {target.from
            ? null
            : ` onto ${target.ref ?? target.commit.slice(0, 8)}`}
        </h2>
        {after === before ? null : (
          <span className="shrink-0 text-muted-foreground">
            → {commitCount(after)}
          </span>
        )}
      </header>
      <PlanList
        rows={rows}
        selected={selected}
        invalid={problem?.index}
        subjects={Object.fromEntries(
          Object.entries(messages.values).flatMap(([commit, text]) =>
            edits[commit] === undefined ? [] : [[commit, text?.split("\n")[0]]],
          ),
        )}
        disabled={command.running || readOnly}
        select={select}
        move={(from, to) => {
          const next = moveRow(rows, from, to);
          if (next !== rows) {
            save(next);
            select(to);
          }
        }}
        apply={(index, action) => save(setAction(rows, index, action))}
        openMessage={
          ownerCommit === undefined ? undefined : () => subject.current?.focus()
        }
      />
      {ownerCommit === undefined ? null : (
        <section
          aria-label="Message"
          className="flex shrink-0 flex-col gap-2 border-border border-t p-3"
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
            root.current?.focus();
          }}
          onConfirm={close}
          className="shrink-0 border-border border-t px-3 py-2"
        />
      ) : (
        <footer className="flex shrink-0 flex-wrap items-center gap-2 border-border border-t px-3 py-2">
          {problem === undefined ? null : (
            <p role="alert" className="basis-full text-meta text-destructive">
              {problem.text}
            </p>
          )}
          {rows.length > unpushedCount(refs, head.branch) ? (
            <p className="basis-full text-meta text-muted-foreground">
              Includes pushed commits, so you may need to force-push afterwards.
            </p>
          ) : null}
          <span
            role="status"
            className="min-w-0 flex-1 truncate text-meta text-muted-foreground"
          >
            {status ??
              ((changed ?? 0) > 0
                ? `Stashes ${changed} ${changed === 1 ? "file" : "files"}`
                : null)}
          </span>
          {command.submittingPlan ? null : (
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                question === undefined ? close() : setCancelling(true)
              }
            >
              Cancel
            </Button>
          )}
          <Button
            aria-keyshortcuts={shortcutAria("submit")}
            size="xs"
            disabled={status !== undefined || problem !== undefined}
            onClick={() => void start()}
          >
            Start rebase
            <ShortcutKeys name="submit" />
          </Button>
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
  return {
    values,
    loading: owners.some(
      (owner) => values[rows[owner]?.commit ?? ""] === undefined,
    ),
  };
}

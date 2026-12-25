import { type ComponentProps, useRef } from "react";
import type { RepositoryCommit } from "#contracts/repository-history/repository-history.contract.ts";
import {
  type FakeRepositoryHistory,
  fakeRepositoryHistory,
  historyOid,
  linearHistory,
} from "#tests-support/history.ts";
import { render } from "#tests-support/render.tsx";
import { noCommitGraphActions } from "#tests-support/workspace-actions.ts";
import {
  CommitGraph,
  type CommitGraphHandle,
  type CommitGraphScope,
} from "#web/features/commit-graph/commit-graph.tsx";
import { automaticHistoryScope } from "#web/features/commit-graph/scope/history-scope.ts";
import { RepositoryHistorySearchControls } from "#web/features/history-search/repository-history-search-controls.tsx";
import { saveRepositoryHistoryOrder } from "#web/features/repository-history/history-order.ts";
import type { HistorySnapshot } from "#web/features/repository-history/history-worker-protocol.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export {
  historyIdentity as identity,
  historyOid,
} from "#tests-support/history.ts";

const graphHistoryIdentity = {
  environmentId: "test-environment",
  repositoryId: "test-logical-repository",
};

export async function renderGraph(
  history: FakeRepositoryHistory,
  roots = [{ name: "main", oid: "0".repeat(40), type: "branch" as const }],
  width = 900,
) {
  saveRepositoryHistoryOrder(graphHistoryIdentity, "topological");
  return render(
    <div style={{ height: 520, width }}>
      <CommitGraphFixture reader={history} roots={roots} />
    </div>,
  );
}

export function SearchableCommitGraph(
  props: ComponentProps<typeof CommitGraphFixture> & {
    readonly reader: FakeRepositoryHistory;
  },
) {
  const { reader, historyScope } = props;
  const graph = useRef<CommitGraphHandle>(null);
  const snapshot = useStore(reader);
  return (
    <div className="flex h-full flex-col">
      <RepositoryHistorySearchControls
        history={reader}
        snapshot={snapshot}
        onNavigate={async (oid, signal, { keepFocus }) => {
          await graph.current?.navigateToOid(oid, signal, { keepFocus });
        }}
        onClear={() => historyScope?.reveal?.(undefined)}
        offline={false}
      />
      <div className="min-h-0 flex-1">
        <CommitGraphFixture {...props} ref={graph} />
      </div>
    </div>
  );
}

export function mergeHistory() {
  const commits = linearHistory(6);
  const parents = [[1, 2], [5], [3, 4], [5], [5], []];
  return commits.map((commit, index) => ({
    ...commit,
    parents: (parents[index] ?? []).map(historyOid),
  }));
}

export function historyReader({
  commits,
  pending,
  status,
}: {
  readonly commits: readonly RepositoryCommit[];
  readonly pending?: Promise<unknown>;
  readonly status: HistorySnapshot["status"];
}) {
  const history = fakeRepositoryHistory({
    commits,
    snapshot: {
      status,
      synchronization: status === "loading" ? "syncing" : "complete",
    },
  });
  if (pending !== undefined) history.hold = pending.then(() => undefined);
  return history;
}

export function history(count: number) {
  return linearHistory(count);
}

export function CommitGraphFixture({
  reader,
  roots,
  historyScope,
  ...props
}: Partial<
  Omit<ComponentProps<typeof CommitGraph>, "history" | "historyScope">
> & {
  readonly reader: FakeRepositoryHistory | undefined;
  readonly roots: CommitGraphScope["roots"];
  readonly historyScope?: Partial<Omit<CommitGraphScope, "roots">>;
}) {
  return (
    <CommitGraph
      {...noCommitGraphActions}
      {...props}
      history={reader}
      historyScope={{
        identity: graphHistoryIdentity,
        roots,
        scope: automaticHistoryScope,
        removableRefKeys: new Set(),
        selections: [],
        toggleRef: () => undefined,
        reveal: () => undefined,
        reset: undefined,
        ...historyScope,
      }}
    />
  );
}

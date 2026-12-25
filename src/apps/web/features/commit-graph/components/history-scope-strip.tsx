import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type { RevisionTarget } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  HorizontalScrollButton,
  horizontalScrollViewport,
  useHorizontalScroll,
} from "#web/components/ui/horizontal-scroll.tsx";
import { CommitRefPill } from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import {
  allBranches,
  type HistorySelection,
  historyRefKey,
} from "#web/features/commit-graph/scope/history-scope.ts";

export function HistoryScopeStrip({
  onToggle,
  onReset,
  removableRefKeys,
  roots,
  selections,
}: {
  readonly onToggle: (target: HistorySelection) => void;
  readonly onReset: () => void;
  readonly removableRefKeys: ReadonlySet<string>;
  readonly roots: readonly RepositoryHistoryRefTarget[];
  readonly selections: readonly HistorySelection[];
}) {
  const detachedHead = roots.find((root) => root.type === "head");
  const { viewport, content, edges, measure, scroll, onKeyDown } =
    useHorizontalScroll();
  return (
    <fieldset className="flex h-10 min-w-0 shrink-0 items-center gap-1.5 border-border border-b bg-[var(--filters-background)] pr-1 pl-3 [--filters-background:var(--repository)]">
      <legend className="sr-only">Custom history scope</legend>
      <div className="relative h-full min-w-0 flex-1">
        <section
          ref={viewport}
          aria-label="Shown in history"
          className={horizontalScrollViewport}
          onKeyDown={onKeyDown}
          onScroll={measure}
          tabIndex={edges.left || edges.right ? 0 : -1}
        >
          <div
            ref={content}
            className="flex h-full w-max translate-y-px items-center gap-1.5"
          >
            {selections.map((selection) => {
              if (selection._tag === "AllBranches") return null;
              const key = historyRefKey(selection);
              const onRemove = removableRefKeys.has(key)
                ? () => onToggle(selection)
                : undefined;
              return (
                <CommitRefPill
                  key={key}
                  quiet
                  label={selectionLabel(selection)}
                  onRemove={onRemove}
                />
              );
            })}
            {selections.length === 0 && detachedHead === undefined ? (
              <span className="text-body text-muted-foreground">No refs</span>
            ) : null}
          </div>
        </section>
        {edges.left ? (
          <HorizontalScrollButton
            direction={-1}
            label="Scroll left"
            background="bg-[var(--filters-background)]"
            onScroll={scroll}
          />
        ) : null}
        {edges.right ? (
          <HorizontalScrollButton
            direction={1}
            label="Scroll right"
            background="bg-[var(--filters-background)]"
            onScroll={scroll}
          />
        ) : null}
      </div>
      {roots.length === 0 ? null : (
        <ScopeButton onClick={() => onToggle(allBranches)}>
          Show all branches
        </ScopeButton>
      )}
      <ScopeButton onClick={onReset}>Show current branch</ScopeButton>
    </fieldset>
  );
}

export function ScopeButton({
  children,
  onClick,
}: {
  readonly children: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-6 shrink-0 rounded-control px-2 text-body text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
    >
      {children}
    </button>
  );
}

function selectionLabel(selection: RevisionTarget) {
  switch (selection._tag) {
    case "Commit":
      return { name: selection.oid.slice(0, 8), type: "commit" as const };
    case "LocalBranch":
      return { name: selection.name, type: "branch" as const };
    case "RemoteBranch":
      return {
        name: `${selection.remote}/${selection.name}`,
        type: "remote-branch" as const,
      };
    case "Tag":
      return { name: selection.name, type: "tag" as const };
  }
}

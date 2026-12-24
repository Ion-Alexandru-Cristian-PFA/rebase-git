import type { RepositoryHistoryRefTarget } from "#contracts/repository-history/repository-history.contract.ts";
import type { RevisionTarget } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  HorizontalScrollButton,
  horizontalScrollViewport,
  useHorizontalScroll,
} from "#web/components/ui/horizontal-scroll.tsx";
import {
  CommitRefPill,
  RefPillLabel,
} from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import {
  allBranches,
  type HistoryScope,
  type HistorySelection,
  historyRefKey,
} from "#web/features/commit-graph/scope/history-scope.ts";

export function HistoryScopeStrip({
  onToggle,
  onReset,
  removableRefKeys,
  roots,
  scope,
  selections,
}: {
  readonly onToggle: (target: HistorySelection) => void;
  readonly onReset: () => void;
  readonly removableRefKeys: ReadonlySet<string>;
  readonly roots: readonly RepositoryHistoryRefTarget[];
  readonly scope: HistoryScope;
  readonly selections: readonly HistorySelection[];
}) {
  const detachedHead = roots.find((root) => root.type === "head");
  const everyBranch = selections.some(({ _tag }) => _tag === "AllBranches");
  const { viewport, content, edges, measure, scroll, onKeyDown } =
    useHorizontalScroll();
  return (
    <fieldset className="flex h-9 min-w-0 shrink-0 items-center gap-1.5 border-border/60 border-b bg-[var(--filters-background)] px-3 [--filters-background:color-mix(in_srgb,var(--muted)_20%,var(--repository))]">
      <legend className="sr-only">{scope._tag} history scope</legend>
      <span className="mr-1 shrink-0 text-body text-muted-foreground">
        Showing
      </span>
      <div className="relative h-full min-w-0 flex-1">
        <section
          ref={viewport}
          aria-label="Shown in history"
          className={horizontalScrollViewport}
          onKeyDown={onKeyDown}
          onScroll={measure}
          tabIndex={edges.left || edges.right ? 0 : -1}
        >
          <div ref={content} className="flex h-full w-max items-center gap-1.5">
            {detachedHead === undefined ? null : (
              <RefPillLabel label={detachedHead} />
            )}
            {selections.map((selection) => {
              const key = historyRefKey(selection);
              const onRemove = removableRefKeys.has(key)
                ? () => onToggle(selection)
                : undefined;
              return selection._tag === "AllBranches" ? (
                <RefPillLabel
                  key={key}
                  label={{ name: "All branches", type: "all" }}
                  onRemove={onRemove}
                />
              ) : (
                <CommitRefPill
                  key={key}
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
      {everyBranch || roots.length === 0 ? null : (
        <button
          type="button"
          onClick={() => onToggle(allBranches)}
          className={stripButton}
        >
          Show all branches
        </button>
      )}
      {scope._tag !== "Custom" ? null : (
        <button type="button" onClick={onReset} className={stripButton}>
          Reset
        </button>
      )}
    </fieldset>
  );
}

const stripButton =
  "h-6 shrink-0 rounded-control px-2 text-body text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary";

function selectionLabel(selection: RevisionTarget) {
  switch (selection._tag) {
    case "Commit":
      return { name: selection.oid.slice(0, 7), type: "commit" as const };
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

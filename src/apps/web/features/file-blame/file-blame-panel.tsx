import { IconArrowLeft } from "@tabler/icons-react";
import { useState } from "react";
import { FileBlameApi } from "#contracts/file-blame/file-blame.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { QueryStatus } from "#web/components/ui/query-status.tsx";
import { CommitRefPill } from "#web/features/commit-graph/components/commit-ref-labels.tsx";
import {
  type BlameHandlers,
  BlameLines,
} from "#web/features/file-blame/blame-lines.tsx";
import {
  type Blamed,
  blockKey,
  blocksToTrace,
  type LineSpan,
  shownRanges,
} from "#web/features/file-blame/blame-ranges.ts";
import {
  type BlameInput,
  isBlameInput,
} from "#web/features/file-blame/file-blame.ts";
import { DiffWorkerPool } from "#web/features/file-diff/diff-worker-pool.tsx";
import { useActiveHead } from "#web/features/refs/repository-refs.ts";
import {
  usePanelFeature,
  useShownFile,
} from "#web/features/workspace-panel/api.ts";
import {
  useEnvironmentQueries,
  useEnvironmentQuery,
} from "#web/platform/query/environment-query.ts";
import {
  type RepositoryScope,
  useRepositoryScope,
} from "#web/platform/query/repository-scope.tsx";

const firstLines = 50;

export function FileBlamePanel(handlers: BlameHandlers) {
  const feature = usePanelFeature();
  const scope = useRepositoryScope();
  const input = isBlameInput(feature?.input) ? feature.input : null;
  const [opened] = useState(input);
  if (input === null || scope === undefined) return null;
  return (
    <DiffWorkerPool>
      <FileBlame
        key={`${input.revision}:${input.path}`}
        scope={scope}
        input={input}
        stepped={input !== opened}
        {...handlers}
      />
    </DiffWorkerPool>
  );
}

function FileBlame({
  scope,
  input,
  stepped,
  ...handlers
}: BlameHandlers & {
  readonly scope: RepositoryScope;
  readonly input: BlameInput;
  readonly stepped: boolean;
}) {
  const feature = usePanelFeature();
  const active = feature?.active !== false;
  useShownFile(input);
  const head = useActiveHead();
  const blame = useEnvironmentQuery(
    FileBlameApi.read,
    {
      repositoryId: scope.repositoryId,
      worktreePath: scope.worktreePath,
      path: input.path,
      revision: input.revision,
    },
    {
      ...(input.revision === null
        ? { changes: "worktree", staleTime: 0, refetchOnWindowFocus: "always" }
        : { changes: "none" }),
      enabled: active,
      keepPrevious: true,
    },
  );
  const start = input.line ?? 1;
  const [shown, setShown] = useState<LineSpan>({
    start,
    end: start + firstLines,
  });
  const [selectedLine, setSelectedLine] = useState(input.line);
  const blamed = blame.data?._tag === "Blamed" ? blame.data : undefined;
  const { ranges, commits, tracing, failed } = useTracedLines(
    scope,
    blamed,
    !active
      ? []
      : selectedLine === undefined
        ? [shown]
        : [shown, { start: selectedLine, end: selectedLine }],
  );
  const { from } = input;
  const revision =
    input.revision === null
      ? head === undefined
        ? undefined
        : head.branch === undefined
          ? { name: head.commit.slice(0, 8), type: "commit" as const }
          : { name: head.branch, type: "branch" as const }
      : { name: input.revision.slice(0, 8), type: "commit" as const };
  return (
    <section aria-label="Blame" className="flex h-full min-h-0 flex-col">
      <header className="flex h-9 shrink-0 items-center gap-2 border-border border-b px-3">
        {from === undefined ? null : (
          <Button
            aria-label={`Back to blame at ${from.revision?.slice(0, 8) ?? "the working tree"}`}
            className="-ml-1.5"
            onClick={() =>
              feature?.dispatch({ type: "open", kind: "blame", input: from })
            }
            size="icon-xs"
            variant="ghost"
          >
            <IconArrowLeft aria-hidden="true" />
          </Button>
        )}
        <span className="min-w-0 flex-1 truncate text-left text-meta text-muted-foreground [direction:rtl]">
          <bdi>{input.path}</bdi>
        </span>
        {tracing ? (
          <span
            role="status"
            className="shrink-0 text-meta text-muted-foreground"
          >
            Loading commits…
          </span>
        ) : null}
        {revision === undefined ? null : <CommitRefPill label={revision} />}
      </header>
      {blame.isError || blame.data === undefined ? (
        <QueryStatus
          error={blame.error}
          loading="Loading blame…"
          onRetry={() => void blame.refetch()}
        />
      ) : blame.data._tag === "Unblamable" ? (
        <p className="p-4 text-body text-muted-foreground">
          {blame.data.reason === "binary"
            ? "Binary file"
            : "This file is too large to blame."}
        </p>
      ) : (
        <>
          {failed === undefined ? null : (
            <QueryStatus
              error={failed.error}
              onRetry={() => void failed.refetch()}
            />
          )}
          <BlameLines
            input={input}
            takesFocus={stepped}
            text={blame.data.text}
            ranges={ranges}
            commits={commits}
            shown={shown}
            onShown={(next) =>
              setShown((current) =>
                current.start === next.start && current.end === next.end
                  ? current
                  : next,
              )
            }
            selectedLine={selectedLine}
            onSelectLine={setSelectedLine}
            {...handlers}
          />
        </>
      )}
    </section>
  );
}

const nothingBlamed: Blamed = {
  _tag: "Blamed",
  text: "",
  ranges: [],
  commits: [],
  untraced: [],
};

function useTracedLines(
  scope: RepositoryScope,
  blame: Blamed = nothingBlamed,
  spans: readonly LineSpan[],
) {
  const blocks = blocksToTrace(blame, spans);
  const queries = useEnvironmentQueries(
    FileBlameApi.trace,
    blocks.map((block) => ({
      repositoryId: scope.repositoryId,
      worktreePath: scope.worktreePath,
      ...block,
    })),
    { changes: "none" },
  );
  const traces = new Map(
    blocks.flatMap((block, index) => {
      const data = queries[index]?.data;
      return data === undefined ? [] : [[blockKey(block), data] as const];
    }),
  );
  return {
    ...shownRanges(blame, traces),
    tracing: queries.some((query) => query.isFetching),
    failed: queries.find((query) => query.isError),
  };
}

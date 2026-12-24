import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  CompareApi,
  type CompareRevisions,
} from "#contracts/repository-comparison/compare-revisions.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  comparison,
  comparisonCommit,
  mainPath,
  repositoryRefs,
  repositoryScope,
  worktree,
} from "#tests-support/fixtures.ts";
import {
  fakeRepositoryHistory,
  historyCommit,
  historyOid,
} from "#tests-support/history.ts";
import { render } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import {
  type CompareInput,
  useCompareActions,
} from "#web/features/comparison/comparison.ts";
import { ComparisonCommits } from "#web/features/comparison/comparison-commits.tsx";
import { ComparisonPanel } from "#web/features/comparison/comparison-panel.tsx";
import { WorkspacePanel } from "#web/features/workspace-panel/workspace-panel.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const main = historyOid(0);
const base = historyOid(1);
const first = historyOid(2);
const second = historyOid(3);
const moved = historyOid(4);

async function fixture(featureTip = second) {
  const tips = { compared: second };
  const compares = vi.fn((command: CompareRevisions) =>
    command.from._tag === "Commit" && command.to._tag === "Commit"
      ? comparison({
          from: command.from.oid,
          to: command.to.oid,
          base: command.from.oid,
          files: [changedFile("src/first.ts")],
        })
      : comparison({
          from: main,
          to: tips.compared,
          base,
          files: [changedFile("src/first.ts"), changedFile("src/second.ts")],
          commits: [
            comparisonCommit({
              oid: second,
              parentOid: first,
              subject: "Second change",
            }),
            comparisonCommit({
              oid: first,
              parentOid: base,
              subject: "First change",
            }),
          ],
        }),
  );
  const requests = fakeRequests(
    respond(CompareApi.compare, (command) => compares(command)),
    respond(CompareApi.diff, (command) => changeDiff(command.path)),
    respond(RepositoryRefsApi.read, () =>
      repositoryRefs({
        branches: [
          { name: "main", target: main },
          { name: "feature", target: featureTip },
        ],
        tags: [{ name: "v1", target: base }],
        worktrees: [worktree(mainPath, "main")],
      }),
    ),
  );
  const tab = "compare:LocalBranch/main...LocalBranch/feature";
  const panelScope = workspacePanelScope();
  saveWorkspacePanel(panelScope, {
    tabs: [tab],
    active: tab,
    open: true,
    inputs: {
      [tab]: {
        _tag: "Compare",
        from: { _tag: "LocalBranch", name: "main" },
        to: { _tag: "LocalBranch", name: "feature" },
      },
    },
  });
  const screen = await render(
    <div className="dark text-foreground" style={{ width: 1200, height: 650 }}>
      <TestWorkspacePanel scope={panelScope}>
        <WorkspacePanel.Group>
          <WorkspacePanel.Sidebar />
          <WorkspacePanel.Main>{() => null}</WorkspacePanel.Main>
          <WorkspacePanel.Pane
            contents={{
              compare: (
                <RepositoryScopeProvider scope={repositoryScope()}>
                  <ComparisonPanel />
                </RepositoryScopeProvider>
              ),
            }}
          />
        </WorkspacePanel.Group>
      </TestWorkspacePanel>
    </div>,
    { environment: { requests } },
  );
  return { screen, compares, tips };
}

function CompareButtons({
  history,
  open,
  target,
  pair,
}: {
  readonly history: Parameters<typeof useCompareActions>[0];
  readonly open: (input: CompareInput) => void;
  readonly target: string;
  readonly pair: readonly string[];
}) {
  const compare = useCompareActions(history, open);
  return [compare.actionFor(target), compare.pairFor(pair)].map((action) =>
    action === undefined ? null : (
      <button key={action.id} type="button" onClick={() => action.run?.()}>
        {action.label}
      </button>
    ),
  );
}

describe("comparison", () => {
  it("changes either side, swaps them and narrows to one commit", async () => {
    const { screen, compares } = await fixture();
    await expect
      .element(screen.getByRole("button", { name: "src/second.ts" }))
      .toBeInTheDocument();

    await screen.getByRole("button", { name: "Compare to feature" }).click();
    await page.getByRole("combobox", { name: "Compare to" }).fill("v1");
    await page.getByRole("option", { name: "v1" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Compare: main → v1" }))
      .toHaveAttribute("aria-selected", "true");
    await screen.getByRole("button", { name: "Swap sides" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Compare: v1 → main" }))
      .toHaveAttribute("aria-selected", "true");
    expect(compares.mock.calls.at(-1)?.[0]).toMatchObject({
      from: { _tag: "Tag", name: "v1" },
      to: { _tag: "LocalBranch", name: "main" },
    });

    await screen.getByRole("button", { name: "First change" }).click();
    await expect
      .element(screen.getByRole("button", { name: "src/second.ts" }))
      .not.toBeInTheDocument();
    expect(compares.mock.calls.at(-1)?.[0]).toMatchObject({
      from: { _tag: "Commit", oid: base },
      to: { _tag: "Commit", oid: first },
      commits: false,
    });
    await expect
      .element(screen.getByRole("button", { name: "First change" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("says which side the changes come from and what they are measured against", async () => {
    const { screen, compares } = await fixture();
    const header = screen.getByRole("region", { name: "Comparison" });
    await expect
      .element(header)
      .toMatchTextContent(/Changes in\s*feature\s*since it split from\s*main/);

    compares.mockImplementation(() =>
      comparison({
        from: main,
        to: base,
        base: main,
        files: [changedFile("src/first.ts")],
      }),
    );
    await screen.getByRole("button", { name: "Compare to feature" }).click();
    await page.getByRole("combobox", { name: "Compare to" }).fill("v1");
    await page.getByRole("option", { name: "v1" }).click();

    await expect
      .element(header)
      .toMatchTextContent(/Changes in\s*v1\s*compared with\s*main/);
  });

  it("shows a clicked commit in the graph and opens its details with a double click or Enter", async () => {
    const run = vi.fn();
    const select = vi.fn();
    const open = vi.fn();
    const screen = await render(
      <ComparisonCommits
        commits={[
          comparisonCommit({ oid: second, parentOid: first, subject: "Newer" }),
        ]}
        complete
        run={undefined}
        onRun={run}
        onSelectCommit={select}
        onOpenDetails={open}
      />,
    );
    const commit = screen.getByRole("button", { name: "Newer" });

    await commit.dblClick();
    expect(select.mock.calls).toEqual([[second]]);
    expect(run.mock.calls).toEqual([[{ first: 0, last: 0 }]]);
    expect(open.mock.calls).toEqual([[second]]);
    await userEvent.keyboard("{Enter}");

    expect(open).toHaveBeenCalledTimes(2);
  });

  it("puts the older of two related commits on the left, also with equal times", async () => {
    const commits = [0, 1, 2].map((index) =>
      historyCommit(
        historyOid(index),
        index === 2 ? [] : [historyOid(index + 1)],
      ),
    );
    const history = fakeRepositoryHistory({ commits });
    const opened: CompareInput[] = [];
    const requests = fakeRequests(
      respond(RepositoryRefsApi.read, () =>
        repositoryRefs({
          branches: [{ name: "main", target: main, worktreePath: mainPath }],
          worktrees: [
            {
              head: { branch: "main", commit: main },
              main: true,
              path: mainPath,
            },
          ],
        }),
      ),
    );
    const screen = await render(
      <RepositoryScopeProvider scope={repositoryScope()}>
        <CompareButtons
          history={history}
          open={(input) => opened.push(input)}
          target={historyOid(2)}
          pair={[historyOid(0), historyOid(1)]}
        />
      </RepositoryScopeProvider>,
      { environment: { requests } },
    );

    await screen.getByRole("button", { name: "Compare with main" }).click();
    await expect.poll(() => opened).toHaveLength(1);
    await screen.getByRole("button", { name: "Compare these two" }).click();
    await expect
      .poll(() => opened)
      .toEqual([
        {
          _tag: "Compare",
          from: { _tag: "Commit", oid: historyOid(2) },
          to: { _tag: "LocalBranch", name: "main" },
        },
        {
          _tag: "Compare",
          from: { _tag: "Commit", oid: historyOid(1) },
          to: { _tag: "Commit", oid: historyOid(0) },
        },
      ]);
  });

  it("reports a failed narrowed comparison instead of showing every change", async () => {
    const { screen, compares } = await fixture();
    const second = screen.getByRole("button", { name: "src/second.ts" });
    await expect.element(second).toBeInTheDocument();
    compares.mockImplementationOnce(() => {
      throw unanswered;
    });

    await screen.getByRole("button", { name: "First change" }).click();
    const retry = screen.getByRole("button", { name: "Retry" });
    await expect.element(retry).toBeVisible();
    await expect.element(second).not.toBeInTheDocument();
    await retry.click();

    await expect
      .element(screen.getByRole("button", { name: "src/first.ts" }))
      .toBeInTheDocument();
    await expect.element(retry).not.toBeInTheDocument();
  });

  it("keeps the shown files until Refresh when a compared branch moves", async () => {
    const { screen, tips } = await fixture(moved);
    await expect
      .element(screen.getByRole("status").filter({ hasText: "feature moved" }))
      .toBeInTheDocument();

    tips.compared = moved;
    await screen.getByRole("button", { name: "Refresh" }).click();

    await expect
      .element(screen.getByText("feature moved"))
      .not.toBeInTheDocument();
  });

  it("renders only the visible commits and moves through the rest from the keyboard", async () => {
    const commits = Array.from({ length: 1_000 }, (_, index) =>
      comparisonCommit({
        oid: historyOid(index + 10),
        parentOid: historyOid(index + 11),
        subject: `Commit ${index}`,
      }),
    );
    const screen = await render(
      <ComparisonCommits
        commits={commits}
        complete
        run={undefined}
        onRun={() => {}}
      />,
    );
    const commit = (index: number) =>
      screen.getByRole("button", { name: `Commit ${index}`, exact: true });
    await expect.element(commit(0)).toBeVisible();
    expect(document.querySelectorAll("[aria-pressed]").length).toBeLessThan(30);

    await commit(0).click();
    for (let step = 0; step < 20; step += 1)
      await userEvent.keyboard("{ArrowDown}");

    await expect.element(commit(20)).toHaveFocus();
    await expect.element(commit(20)).toBeInViewport();
  });
});

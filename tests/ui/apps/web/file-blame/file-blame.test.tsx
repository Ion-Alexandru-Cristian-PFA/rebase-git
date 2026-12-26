import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { AuthorAvatarsApi } from "#contracts/author-avatars/author-avatars.contract.ts";
import {
  CommitInspectionApi,
  type InspectCommitDiff,
} from "#contracts/commit-inspection/commit-inspection.contract.ts";
import {
  FileBlameApi,
  type LineTrace,
  type ReadFileBlame,
  type TraceLines,
} from "#contracts/file-blame/file-blame.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import {
  blameCommit,
  changeDiff,
  changedFile,
  commitInspection,
  fileBlame,
  lineTrace,
  mainPath,
  repositoryRefs,
  repositoryScope,
  worktree,
} from "#tests-support/fixtures.ts";
import { historyOid } from "#tests-support/history.ts";
import { render } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestPanel,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import { useCommitInspection } from "#web/app/workspace/use-commit-inspection.ts";
import { CommitInspection } from "#web/features/commit-inspection/commit-inspection.tsx";
import { FileBlamePanel } from "#web/features/file-blame/file-blame-panel.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const scope = repositoryScope();
const tidied = blameCommit({
  oid: "1".repeat(40),
  subject: "Tidy the app",
  previous: { oid: "2".repeat(40), path: "lib/app.ts" },
});
const added = blameCommit({
  oid: "2".repeat(40),
  subject: "Add the app",
  path: "lib/app.ts",
});

function Workspace({
  onSelectCommit,
}: {
  readonly onSelectCommit?: (oid: string) => void;
}) {
  const { open } = useCommitInspection();
  return (
    <TestPanel
      contents={{
        commit: (
          <CommitInspection
            onOpenCommit={() => {}}
            scope={{
              repositoryId: scope.repositoryId,
              worktreePath: scope.worktreePath,
            }}
            connected
            writable
          />
        ),
        blame: (
          <RepositoryScopeProvider scope={scope}>
            <FileBlamePanel
              onOpenDetails={open}
              onSelectCommit={onSelectCommit}
            />
          </RepositoryScopeProvider>
        ),
      }}
    />
  );
}

async function fixture() {
  const blames = vi.fn((_request: ReadFileBlame) =>
    fileBlame({
      text: "one\ntwo\nthree\nfour",
      ranges: [
        { start: 1, count: 2, oid: tidied.oid, originalLine: 1 },
        { start: 3, count: 1, oid: null, originalLine: 3 },
        { start: 4, count: 1, oid: added.oid, originalLine: 7 },
      ],
      commits: [tidied, added],
    }),
  );
  const traces = vi.fn(
    async (_request: TraceLines): Promise<LineTrace> => lineTrace(),
  );
  const followed = vi.fn((_oid: string) => {});
  const diffs = vi.fn((command: InspectCommitDiff) => changeDiff(command.path));
  const requests = fakeRequests(
    respond(FileBlameApi.read, (request) => blames(request)),
    respond(FileBlameApi.trace, (request) => traces(request)),
    respond(CommitInspectionApi.inspect, (command) =>
      commitInspection({
        oid: command.oid,
        files:
          command.oid === added.oid
            ? [changedFile("README.md"), changedFile("lib/app.ts", "A")]
            : [changedFile("src/app.ts")],
      }),
    ),
    respond(CommitInspectionApi.inspectDiff, (command) => diffs(command)),
    respond(RepositoryRefsApi.read, () =>
      repositoryRefs({ worktrees: [worktree(mainPath, "main")] }),
    ),
  );
  const panelScope = workspacePanelScope();
  saveWorkspacePanel(panelScope, {
    tabs: ["commit"],
    active: "commit",
    open: true,
    inputs: { commit: historyOid(0) },
  });
  const screen = await render(
    <div className="dark text-foreground" style={{ width: 1200, height: 650 }}>
      <TestWorkspacePanel scope={panelScope}>
        <Workspace onSelectCommit={followed} />
      </TestWorkspacePanel>
    </div>,
    { environment: { requests } },
  );
  return { screen, blames, traces, followed, diffs };
}

describe("file blame", () => {
  it("opens the introducing commit at its line and steps back from an earlier blame in the same tab", async () => {
    const { screen, blames, diffs } = await fixture();
    await screen.getByRole("button", { name: "app.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "Blame" }).click();

    const tab = screen.getByRole("tab", { name: "Blame: app.ts" });
    await expect.element(tab).toHaveAttribute("aria-selected", "true");
    await expect
      .poll(() => blames.mock.calls.at(-1)?.[0])
      .toMatchObject({ path: "src/app.ts", revision: historyOid(0) });
    const introduced = screen.getByRole("option", { name: /Add the app/ });
    await introduced.click();
    await expect.element(introduced).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowUp}");
    await expect
      .element(screen.getByRole("option", { name: /Uncommitted/ }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowDown}{Enter}");

    await expect
      .element(screen.getByRole("tab", { name: "Commit", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByRole("button", { name: /^lib\/app\.ts/ }))
      .toHaveAttribute("aria-pressed", "true");
    expect(diffs).toHaveBeenCalledWith(
      expect.objectContaining({ oid: added.oid, path: "lib/app.ts" }),
    );
    await tab.click();
    await expect.element(introduced).toHaveAttribute("aria-selected", "true");

    await screen
      .getByRole("option", { name: /Tidy the app/ })
      .click({ button: "right" });
    await screen
      .getByRole("menuitem", { name: "Blame before this commit" })
      .click();

    await expect
      .poll(() => blames.mock.calls.at(-1)?.[0])
      .toMatchObject({ path: "lib/app.ts", revision: added.oid });
    expect(screen.getByRole("tab").elements()).toHaveLength(2);
    const back = screen.getByRole("button", {
      name: "Back to blame at 00000000",
    });
    await back.click();
    await expect.element(back).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("listbox", { name: "Blamed lines" }))
      .toHaveFocus();
    await expect
      .element(screen.getByRole("option", { name: /Tidy the app/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("moves an open blame tab to the line it is opened at again", async () => {
    const { screen, blames } = await fixture();
    blames.mockImplementation(() =>
      fileBlame({
        text: "one\ntwo\nthree",
        ranges: [
          { start: 1, count: 1, oid: tidied.oid, originalLine: 1 },
          { start: 2, count: 1, oid: added.oid, originalLine: 2 },
          { start: 3, count: 1, oid: tidied.oid, originalLine: 3 },
        ],
        commits: [tidied, added],
      }),
    );
    const blamed = screen.getByRole("option", { name: /Tidy the app/ });
    const blameBefore = async (row: number) => {
      await blamed.nth(row).click({ button: "right" });
      await screen
        .getByRole("menuitem", { name: "Blame before this commit" })
        .click();
      await expect
        .element(
          screen.getByRole("button", { name: "Back to blame at 00000000" }),
        )
        .toBeVisible();
      await expect
        .element(blamed.nth(row))
        .toHaveAttribute("aria-selected", "true");
    };
    await screen.getByRole("button", { name: "app.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "Blame" }).click();

    await blameBefore(0);
    await screen
      .getByRole("button", { name: "Back to blame at 00000000" })
      .click();
    await blameBefore(1);
  });

  it("shows the code at once and only the commits behind the lines on screen", async () => {
    const lineCount = 2_000;
    const head = historyOid(0);
    const { screen, blames, traces } = await fixture();
    const answer = Promise.withResolvers<void>();
    blames.mockImplementation(() =>
      fileBlame({
        text: Array.from(
          { length: lineCount },
          (_, index) => `line ${index + 1}`,
        ).join("\n"),
        ranges: [{ start: 1, count: lineCount, oid: head, originalLine: 1 }],
        commits: [],
        untraced: [{ oid: head, path: "src/app.ts" }],
      }),
    );
    traces.mockImplementation(async ({ start }) => {
      await answer.promise;
      return lineTrace({
        ranges: [
          { start, count: 195, oid: tidied.oid, originalLine: start },
          { start: start + 195, count: 5, oid: added.oid, originalLine: 1 },
        ],
        commits: [tidied, added],
      });
    });
    await screen.getByRole("button", { name: "app.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "Blame" }).click();

    await expect
      .element(screen.getByText("line 3", { exact: true }))
      .toBeVisible();
    const loading = screen.getByText("Loading commits…");
    await expect.element(loading).toBeVisible();
    expect(screen.getByRole("option").elements()).toHaveLength(0);
    answer.resolve();
    await expect
      .element(screen.getByRole("option", { name: /Tidy the app/ }))
      .toBeVisible();
    await expect.element(loading).not.toBeInTheDocument();
    expect(traces.mock.calls.map(([request]) => request.start)).toEqual([1]);

    await screen.getByRole("listbox", { name: "Blamed lines" }).click();
    await userEvent.keyboard("{End}");
    await expect
      .element(screen.getByRole("option", { name: /Add the app/ }))
      .toHaveAttribute("aria-selected", "true");
    expect(
      Math.max(...traces.mock.calls.map(([request]) => request.start)),
    ).toBe(1_801);
    expect(traces.mock.calls.length).toBeLessThan(6);
  });

  it("steps into lines whose commits are still loading from the side it comes from", async () => {
    const head = historyOid(0);
    const { screen, blames, traces, followed } = await fixture();
    blames.mockImplementation(() =>
      fileBlame({
        text: Array.from({ length: 600 }, (_, index) => `${index}`).join("\n"),
        ranges: [{ start: 1, count: 600, oid: head, originalLine: 1 }],
        commits: [],
        untraced: [{ oid: head, path: "src/app.ts" }],
      }),
    );
    const answers = new Map<number, PromiseWithResolvers<void>>();
    traces.mockImplementation(async ({ start }) => {
      const answer = Promise.withResolvers<void>();
      answers.set(start, answer);
      if (start !== 1) await answer.promise;
      return lineTrace({
        ranges: [
          { start, count: 100, oid: tidied.oid, originalLine: start },
          { start: start + 100, count: 100, oid: added.oid, originalLine: 1 },
        ],
        commits: [tidied, added],
      });
    });
    await screen.getByRole("button", { name: "app.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "Blame" }).click();
    const selected = screen.getByRole("option", { selected: true });
    await screen.getByRole("option", { name: /Tidy the app/ }).click();

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.poll(() => answers.has(201)).toBe(true);
    expect(followed.mock.lastCall).toEqual([added.oid]);
    answers.get(201)?.resolve();
    await expect.element(selected).toHaveAccessibleName(/Tidy the app/);
    await expect.poll(() => followed.mock.lastCall).toEqual([tidied.oid]);

    await userEvent.keyboard("{End}");
    await expect.poll(() => answers.has(401)).toBe(true);
    answers.get(401)?.resolve();
    await expect.element(selected).toHaveAccessibleName(/Add the app/);
    await expect.poll(() => followed.mock.lastCall).toEqual([added.oid]);
  });

  it("expands commits from the handle and leaves clicked code alone", async () => {
    const { screen } = await fixture();
    await screen.getByRole("button", { name: "app.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "Blame" }).click();
    const option = screen.getByRole("option", { name: /Tidy the app/ });
    const subject = screen.getByText("Tidy the app", { exact: true });
    await expect.element(option).toBeVisible();
    await expect.element(subject).not.toBeInTheDocument();

    await screen.getByText("two", { exact: true }).click();
    await expect.element(option).toHaveAttribute("aria-selected", "false");

    const handle = screen.getByRole("button", { name: "Commits", exact: true });
    await handle.click();
    await expect.element(handle).toHaveAttribute("aria-expanded", "true");
    await expect.element(subject).toBeVisible();
    await handle.click();
    await expect.element(subject).not.toBeInTheDocument();
  });

  it("keeps the line being read in place when the column expands", async () => {
    const { screen, blames } = await fixture();
    const lines = Array.from(
      { length: 1_500 },
      (_, index) => `${index + 1} ${"word ".repeat((index * 7) % 60)}`,
    );
    blames.mockImplementation(() =>
      fileBlame({ text: lines.join("\n"), ranges: [], commits: [] }),
    );
    await screen.getByRole("button", { name: "app.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "Blame" }).click();
    const list = screen.getByRole("listbox", { name: "Blamed lines" });
    const codeLines = () => [
      ...(list
        .element()
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelectorAll("[data-line]") ?? []),
    ];
    await expect.poll(() => codeLines().length).toBeGreaterThan(0);
    const scroller = list.element().parentElement?.parentElement as HTMLElement;
    const top = () => {
      const edge = scroller.getBoundingClientRect().top + 1;
      return codeLines()
        .find((line) => line.getBoundingClientRect().bottom > edge)
        ?.getAttribute("data-line");
    };
    scroller.scrollTop = 30_000;
    await expect.poll(() => Number(top() ?? 0)).toBeGreaterThan(300);
    const before = top();

    const handle = screen.getByRole("button", { name: "Commits", exact: true });
    for (const expanded of ["true", "false"]) {
      await handle.click();
      await expect.element(handle).toHaveAttribute("aria-expanded", expanded);
      await expect.poll(top).toBe(before);
    }
  });

  it("renders only visible blame rows and keeps keyboard navigation across them", async () => {
    const rangeCount = 60;
    const linesPerRange = 10;
    const text = Array.from(
      { length: rangeCount * linesPerRange },
      (_, index) => `const line${index + 1} = ${index + 1};`,
    ).join("\n");
    const commits = Array.from({ length: rangeCount }, (_, index) =>
      blameCommit({
        oid: `${index.toString(16).padStart(40, "0")}`,
        subject: `Change range ${index + 1}`,
        author: `Author ${index + 1}`,
        email: `author-${index + 1}@example.test`,
      }),
    );
    const ranges = commits.map((commit, index) => ({
      start: index * linesPerRange + 1,
      count: linesPerRange,
      oid: commit.oid,
      originalLine: index * linesPerRange + 1,
    }));
    const avatarEmails: string[] = [];
    const requests = fakeRequests(
      respond(FileBlameApi.read, () => fileBlame({ text, ranges, commits })),
      respond(CommitInspectionApi.inspect, (command) =>
        commitInspection({
          oid: command.oid,
          files: [changedFile("src/large.ts")],
        }),
      ),
      respond(CommitInspectionApi.inspectDiff, (command) =>
        changeDiff(command.path),
      ),
      respond(AuthorAvatarsApi.read, (request) => {
        avatarEmails.push(request.email);
        return null;
      }),
      respond(RepositoryRefsApi.read, () =>
        repositoryRefs({ worktrees: [worktree(mainPath, "main")] }),
      ),
    );
    const panelScope = workspacePanelScope();
    saveWorkspacePanel(panelScope, {
      tabs: ["commit"],
      active: "commit",
      open: true,
      inputs: { commit: historyOid(0) },
    });
    const screen = await render(
      <div
        className="dark text-foreground"
        style={{ width: 1200, height: 480 }}
      >
        <TestWorkspacePanel scope={panelScope}>
          <Workspace />
        </TestWorkspacePanel>
      </div>,
      { environment: { requests } },
    );

    await screen.getByRole("button", { name: "large.ts actions" }).click();
    await screen.getByRole("menuitem", { name: "Blame" }).click();

    const listbox = screen.getByRole("listbox", { name: "Blamed lines" });
    await expect
      .element(screen.getByRole("option", { name: /Change range 1\b/ }))
      .toBeVisible();
    await expect
      .poll(
        () =>
          listbox
            .element()
            .querySelector("diffs-container")
            ?.shadowRoot?.querySelectorAll("[data-line]").length ?? 0,
      )
      .toBeGreaterThan(0);

    const renderedLines =
      listbox
        .element()
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelectorAll("[data-line]").length ?? 0;
    expect(renderedLines).toBeLessThan(rangeCount * linesPerRange);
    expect(screen.getByRole("option").elements().length).toBeLessThan(
      rangeCount,
    );
    expect(avatarEmails).not.toContain(`author-${rangeCount}@example.test`);

    await screen.getByRole("option", { name: /Change range 2\b/ }).click();
    await userEvent.keyboard("{End}");
    const lastOption = screen.getByRole("option", {
      name: new RegExp(`Change range ${rangeCount}\\b`),
    });
    await expect.element(lastOption).toHaveAttribute("aria-selected", "true");
    await expect.element(lastOption).toBeInViewport();
    await expect
      .poll(() => avatarEmails)
      .toContain(`author-${rangeCount}@example.test`);
    await userEvent.keyboard("{ArrowUp}");
    await expect
      .element(
        screen.getByRole("option", {
          name: new RegExp(`Change range ${rangeCount - 1}\\b`),
        }),
      )
      .toHaveAttribute("aria-selected", "true");
  });
});

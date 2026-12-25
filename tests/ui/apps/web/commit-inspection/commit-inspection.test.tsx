import type { ReactNode } from "react";
import {
  afterEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  CommitInspectionApi,
  type CommitInspection as Details,
  type InspectCommit,
  type InspectCommitDiff,
  type PreviewRestore,
  type RestoreFiles,
  type RestoreOverwrites,
} from "#contracts/commit-inspection/commit-inspection.contract.ts";
import {
  type DiscardedChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import {
  type SignatureCheck,
  SignatureVerificationApi,
} from "#contracts/signature-verification/signature-verification.contract.ts";
import {
  CommitGraphFixture,
  history,
  historyOid,
  historyReader,
} from "#tests-support/commit-graph-fixture.tsx";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changeDiff,
  changedFile,
  discardedChanges,
  repositoryChanges,
  repositoryScope,
  uncheckedSignature,
  unknownKeySignature,
  unsignedSignature,
  verifiedSignature,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import { useCommitInspection } from "#web/app/workspace/use-commit-inspection.ts";
import type { CommitMatch } from "#web/features/commit-inspection/commit-input.ts";
import { CommitInspection } from "#web/features/commit-inspection/commit-inspection.tsx";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import { saveNewUi } from "#web/features/new-ui/new-ui.tsx";
import { WorkspacePanel } from "#web/features/workspace-panel/workspace-panel.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

function Inspection({
  connected,
  children,
}: {
  readonly connected: boolean;
  readonly children: (
    inspection: ReturnType<typeof useCommitInspection>,
  ) => ReactNode;
}) {
  return children(useCommitInspection(connected));
}

interface InspectionClient {
  readonly inspect: (command: InspectCommit) => Details | Promise<Details>;
  readonly diff: (
    command: InspectCommitDiff,
  ) => ChangeDiff | Promise<ChangeDiff>;
}

const graphScope = repositoryScope({ writable: false });

function details(oid = historyOid(0), parentOid = historyOid(1)): Details {
  return {
    oid,
    parentOid,
    parents: [historyOid(1), historyOid(2)],
    mentions: [],
    message: `Message ${oid}\n\nFull body.`,
    author: {
      name: "Alex",
      email: "alex@example.test",
      date: "2026-09-15T10:00:00+03:00",
    },
    committer: {
      name: "Jamie",
      email: "jamie@example.test",
      date: "2026-09-15T11:00:00+03:00",
    },
    files: [
      changedFile("src/first.bin"),
      changedFile("src/second.bin", "R", "old.bin"),
    ],
    truncated: false,
  };
}
function diff(path: string, bytes = 100) {
  return changeDiff(path, { afterBytes: bytes });
}
async function fixture(
  overrides: Partial<InspectionClient> = {},
  saved?: object,
  writable = true,
) {
  const client = {
    inspect: vi.fn(
      overrides.inspect ??
        ((command: InspectCommit) => details(command.oid, command.parentOid)),
    ),
    diff: vi.fn(
      overrides.diff ?? ((command: InspectCommitDiff) => diff(command.path)),
    ),
  };
  const restores: RestoreFiles[] = [];
  const undone: DiscardedChanges[] = [];
  const previews: PreviewRestore[] = [];
  const verified: string[] = [];
  const signatures = new Map<
    string,
    SignatureCheck | Promise<SignatureCheck>
  >();
  const overwrites: RestoreOverwrites[] = [];
  const requests = fakeRequests(
    respond(CommitInspectionApi.inspect, (command) => client.inspect(command)),
    respond(
      SignatureVerificationApi.verify,
      ({ object }): SignatureCheck | Promise<SignatureCheck> => {
        verified.push(object);
        return signatures.get(object) ?? unsignedSignature();
      },
    ),
    respond(CommitInspectionApi.inspectDiff, (command) => client.diff(command)),
    respond(CommitInspectionApi.previewRestore, (command) => {
      previews.push(command);
      return diff(command.path, 333);
    }),
    respond(CommitInspectionApi.restore, async (command) => {
      restores.push(command);
      const failure = overwrites.shift();
      if (failure !== undefined) throw rejected(failure);
      return discardedChanges();
    }),
    respond(RepositoryChangesApi.undoDiscard, ({ discarded }) => {
      undone.push(discarded);
      return { changes: repositoryChanges(), diff: null };
    }),
  );
  const reader = historyReader({ commits: history(40), status: "ready" });
  const panelScope = workspacePanelScope();
  if (saved) saveWorkspacePanel(panelScope, saved);
  const panel: { openMatch?: (oid: string, match: CommitMatch) => void } = {};
  const tree = (connected = true) => (
    <div className="dark text-foreground" style={{ width: 1200, height: 650 }}>
      <TestWorkspacePanel scope={panelScope}>
        <Inspection connected={connected}>
          {(inspection) => {
            panel.openMatch = inspection.openMatch;
            return (
              <WorkspacePanel.Group>
                <WorkspacePanel.Sidebar>Branches</WorkspacePanel.Sidebar>
                <WorkspacePanel.Main>
                  {() => (
                    <RepositoryScopeProvider scope={graphScope}>
                      <CommitGraphFixture
                        ref={inspection.graphRef}
                        reader={reader}
                        repositoryName="test"
                        roots={[
                          { type: "branch", name: "main", oid: historyOid(0) },
                        ]}
                        onOpenDetails={inspection.open}
                        onActiveCommitChange={inspection.select}
                        toolbarActions={<WorkspacePanel.Controls />}
                      />
                    </RepositoryScopeProvider>
                  )}
                </WorkspacePanel.Main>
                <WorkspacePanel.Pane
                  contents={{
                    commit: (
                      <CommitInspection
                        scope={{
                          repositoryId: "repository",
                          worktreePath: "/repo",
                        }}
                        connected={connected}
                        writable={writable}
                        onOpenCommit={inspection.openInGraph}
                      />
                    ),
                    changes: (
                      <input
                        aria-label="Working draft"
                        defaultValue="Keep this draft"
                      />
                    ),
                  }}
                />
              </WorkspacePanel.Group>
            );
          }}
        </Inspection>
      </TestWorkspacePanel>
    </div>
  );
  const screen = await render(tree(), {
    environment: { requests },
    queryClient: testChanges().queryClient,
  });
  return {
    screen,
    client,
    restores,
    undone,
    previews,
    overwrites,
    verified,
    signatures,
    grid: screen.getByRole("grid"),
    panelScope,
    openMatch: (match: CommitMatch) => panel.openMatch?.(historyOid(0), match),
    connect: (connected: boolean) => screen.rerender(tree(connected)),
  };
}

function saveDiffPreferences(preferences: Partial<DiffPreferences>) {
  const key = "rebase:diff-preferences:v1";
  localStorage.setItem(key, JSON.stringify(preferences));
  onTestFinished(() => localStorage.removeItem(key));
}

function openedOn(match: CommitMatch) {
  return {
    tabs: ["commit"],
    active: "commit",
    open: true,
    inputs: { commit: { oid: historyOid(0), match } },
  };
}

afterEach(() => saveNewUi(false));

describe("commit inspection", () => {
  it("reads the commit and checks its signature at the same time, once", async () => {
    let answerInspect = () => {};
    const inspectAnswered = new Promise<void>((resolve) => {
      answerInspect = resolve;
    });
    let answerVerify = () => {};
    const verifyAnswered = new Promise<void>((resolve) => {
      answerVerify = resolve;
    });
    const { screen, grid, client, verified, signatures } = await fixture({
      inspect: async (command) => {
        await inspectAnswered;
        return details(command.oid, command.parentOid);
      },
    });
    signatures.set(
      historyOid(0),
      verifyAnswered.then(() => verifiedSignature()),
    );
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();

    await expect.poll(() => verified).toEqual([historyOid(0)]);
    await expect.poll(() => client.inspect.mock.calls.length).toBe(1);
    answerInspect();
    answerVerify();
    await expect
      .element(screen.getByRole("button", { name: "Signature: Verified" }))
      .toBeVisible();
    expect(verified).toEqual([historyOid(0)]);
  });

  it("checks a signature that could not be checked again when its commit is reopened", async () => {
    const { screen, grid, verified, signatures } = await fixture();
    signatures.set(historyOid(0), uncheckedSignature("TimedOut"));
    const open = async (index: number) => {
      await grid
        .getByRole("row", { name: new RegExp(`^Commit ${index},`) })
        .dblClick();
      await expect
        .element(
          screen.getByRole("heading", { name: `Message ${historyOid(index)}` }),
        )
        .toBeVisible();
    };

    await open(0);
    await expect
      .element(screen.getByRole("button", { name: "Signature: Can't check" }))
      .toBeVisible();
    signatures.set(historyOid(0), verifiedSignature());
    await open(1);
    await open(0);

    await expect
      .element(screen.getByRole("button", { name: "Signature: Verified" }))
      .toBeVisible();
    expect(verified).toEqual([historyOid(0), historyOid(1), historyOid(0)]);
  });

  it("checks a commit's signature again only after the window regains focus", async () => {
    const { screen, grid, verified, signatures } = await fixture();
    signatures.set(historyOid(0), verifiedSignature());
    signatures.set(historyOid(1), verifiedSignature());
    const signature = (label: string) =>
      screen.getByRole("button", { name: `Signature: ${label}` });
    const open = async (index: number) => {
      await grid
        .getByRole("row", { name: new RegExp(`^Commit ${index},`) })
        .dblClick();
      await expect
        .element(
          screen.getByRole("heading", { name: `Message ${historyOid(index)}` }),
        )
        .toBeVisible();
    };

    await open(0);
    await expect.element(signature("Verified")).toBeVisible();
    await open(1);
    await expect.element(signature("Verified")).toBeVisible();
    await open(0);
    await expect.element(signature("Verified")).toBeVisible();
    expect(verified).toEqual([historyOid(0), historyOid(1)]);

    signatures.set(historyOid(1), unknownKeySignature("KeyMissing"));
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => verified).toHaveLength(3);
    await open(1);

    await expect.element(signature("Unknown key")).toBeVisible();
    expect(verified).toEqual([
      historyOid(0),
      historyOid(1),
      historyOid(0),
      historyOid(1),
    ]);
  });

  it("renders a root commit's text patch through the shared viewer", async () => {
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        parentOid: null,
        parents: [],
        files: [changedFile("src/initial.ts", "A")],
      }),
      diff: (command) => ({
        ...diff(command.path),
        kind: "text",
        before: null,
        after: "export const initial = true;\n",
        patch:
          '--- "src/initial.ts"\n+++ "src/initial.ts"\n@@ -0,0 +1,1 @@\n+export const initial = true;\n',
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await expect
      .poll(
        () =>
          document.querySelector("diffs-container")?.shadowRoot?.textContent,
      )
      .toContain("export const initial = true;");
    await expect
      .element(
        screen.getByRole("button", {
          name: /^(Stage|Unstage|Discard) |Amend/,
        }),
      )
      .not.toBeInTheDocument();
  });
  it("steps through the hunks of one file after another from the keyboard", async () => {
    const paths = ["src/a.ts", "src/b.ts"];
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: paths.map((path) => changedFile(path)),
      }),
      diff: ({ path }) => ({
        ...diff(path),
        kind: "partial",
        patch: `--- "${path}"\n+++ "${path}"\n@@ -1,1 +1,1 @@\n-a\n+b\n@@ -50,1 +50,1 @@\n-c\n+d\n`,
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const at = (hunk: string) =>
      expect
        .element(screen.getByText(hunk, { exact: true }))
        .toBeInTheDocument();
    const shown = (path: string) =>
      expect
        .element(screen.getByRole("button", { name: path, exact: true }))
        .toHaveAttribute("aria-pressed", "true");
    await at("2 hunks");
    grid.element().focus();

    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await at("Hunk 1 of 2");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 0,/ }))
      .toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await at("Hunk 2 of 2");
    await shown("src/a.ts");
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await shown("src/b.ts");
    await at("Hunk 1 of 2");
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await shown("src/a.ts");
    await at("Hunk 2 of 2");

    await screen.getByRole("button", { name: "View options" }).click();
    await screen.getByRole("menuitem", { name: /^Find/ }).click();
    const find = screen.getByRole("textbox", { name: "Find in file" });
    await expect.element(find).toHaveFocus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await shown("src/a.ts");
    await expect.element(find).toHaveFocus();
  });
  it("shows hidden unchanged lines on demand and omits the control for an added file", async () => {
    const { screen, grid } = await fixture({
      diff: (command) => ({
        ...diff(command.path),
        kind: "text",
        before:
          command.path === "src/first.bin"
            ? "retained heading\nretained context\nold\n"
            : null,
        after:
          command.path === "src/first.bin"
            ? "retained heading\nretained context\nnew\n"
            : "added content\n",
        patch:
          command.path === "src/first.bin"
            ? "--- src/first.bin\n+++ src/first.bin\n@@ -3 +3 @@\n-old\n+new\n"
            : "--- src/second.bin\n+++ src/second.bin\n@@ -0,0 +1 @@\n+added content\n",
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const content = () =>
      screen
        .getByRole("region", { name: "Commit file diff" })
        .element()
        .querySelector("diffs-container")?.shadowRoot?.textContent;
    await expect.poll(content).toContain("new");
    await expect.poll(content).not.toContain("retained heading");
    const unchanged = screen.getByRole("button", {
      name: "Show all lines",
    });
    const options = screen.getByRole("button", { name: "View options" });
    const showUnchanged = page.getByRole("menuitemcheckbox", {
      name: "Show all lines",
    });
    await options.click();
    await showUnchanged.click();
    await userEvent.keyboard("{Escape}");
    await expect.element(unchanged).toHaveAttribute("aria-pressed", "true");
    await expect.poll(content).toContain("retained heading");
    await unchanged.click();
    await expect.poll(content).not.toContain("retained heading");
    await screen.getByRole("button", { name: /^src\/second.bin/ }).click();
    await expect.poll(content).toContain("added content");
    await options.click();
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: "Word wrap" }))
      .toBeVisible();
    await expect.element(showUnchanged).not.toBeInTheDocument();
  });

  it("shows a large file's changes and reads the whole file only for unchanged lines", async () => {
    const patch =
      "--- src/first.bin\n+++ src/first.bin\n@@ -3 +3 @@\n-old\n+new\n";
    const { screen, grid, client } = await fixture({
      diff: (command) =>
        command.whole
          ? {
              ...diff(command.path),
              kind: "text",
              before: "retained heading\nretained context\nold\n",
              after: "retained heading\nretained context\nnew\n",
              patch,
            }
          : { ...diff(command.path), kind: "partial", patch },
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const content = () =>
      screen
        .getByRole("region", { name: "Commit file diff" })
        .element()
        .querySelector("diffs-container")?.shadowRoot?.textContent;
    await expect.poll(content).toContain("new");
    expect(content()).not.toContain("retained heading");
    expect(
      client.diff.mock.calls.map(([command]) => command.whole),
    ).not.toContain(true);
    await screen.getByRole("button", { name: "View options" }).click();
    await page
      .getByRole("menuitemcheckbox", { name: "Show all lines" })
      .click();
    await expect.poll(content).toContain("retained heading");
    expect(client.diff.mock.calls.at(-1)?.[0].whole).toBe(true);
  });

  it.each([true, false])(
    "finds unchanged lines of a large file or says they weren't searched, readable: %s",
    async (readable) => {
      const patch =
        "--- src/first.bin\n+++ src/first.bin\n@@ -3 +3 @@\n-old\n+new\n";
      const { screen, grid } = await fixture({
        diff: (command) =>
          !command.whole
            ? { ...diff(command.path), kind: "partial", patch }
            : readable
              ? {
                  ...diff(command.path),
                  kind: "text",
                  before: "retained heading\nretained context\nold\n",
                  after: "retained heading\nretained context\nnew\n",
                  patch,
                }
              : { ...diff(command.path), kind: "large" },
      });
      await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
      await screen.getByRole("button", { name: "View options" }).click();
      await page.getByRole("menuitem", { name: /^Find/ }).click();
      const find = page.getByRole("textbox", { name: "Find in file" });
      await find.fill("retained");
      await expect
        .element(
          page.getByText(readable ? "1/2" : "None in changes", { exact: true }),
        )
        .toBeVisible();
      await find.fill("new");
      await expect
        .element(page.getByText(readable ? "1/1" : "1/1+", { exact: true }))
        .toBeVisible();
    },
  );

  it("renders only the visible part of a large diff and scrolls to the focused line", async () => {
    const lines = Array.from({ length: 600 }, (_, index) => `row${index + 1}`);
    const patch = `--- src/first.bin\n+++ src/first.bin\n@@ -1,600 +1,600 @@\n${lines
      .map((line) => (line === "row551" ? "-row551\n+changed" : ` ${line}`))
      .join("\n")}\n`;
    const { screen } = await fixture(
      {
        diff: (command) => ({
          ...diff(command.path),
          kind: "text",
          before: `${lines.join("\n")}\n`,
          after: `${lines.map((line) => (line === "row551" ? "changed" : line)).join("\n")}\n`,
          patch,
        }),
      },
      {
        tabs: ["commit"],
        active: "commit",
        open: true,
        inputs: {
          commit: {
            oid: historyOid(0),
            path: "src/first.bin",
            lines: { start: 551, end: 551 },
          },
        },
      },
    );
    const shadow = () =>
      screen
        .getByRole("region", { name: "Commit file diff" })
        .element()
        .querySelector("diffs-container")?.shadowRoot;
    const focused = () =>
      shadow()?.querySelector<HTMLElement>(
        '[data-line="551"][data-line-type="change-addition"]',
      ) ?? null;
    await expect.poll(focused).not.toBeNull();
    await expect
      .element(page.elementLocator(focused() as HTMLElement))
      .toBeInViewport();
    expect(shadow()?.querySelectorAll("[data-line]").length).toBeLessThan(
      lines.length,
    );
  });

  it("reveals ten hidden lines of a large file per click and the whole gap on shift-click", async () => {
    const rows = (changed: string) =>
      Array.from({ length: 30 }, (_, index) =>
        index === 24 ? changed : `row${String(index + 1).padStart(2, "0")}`,
      ).join("\n");
    const patch =
      "--- src/first.bin\n+++ src/first.bin\n@@ -22,7 +22,7 @@\n row22\n row23\n row24\n-old\n+new\n row26\n row27\n row28\n";
    const { screen, grid } = await fixture({
      diff: (command) =>
        command.whole
          ? {
              ...diff(command.path),
              kind: "text",
              before: `${rows("old")}\n`,
              after: `${rows("new")}\n`,
              patch,
            }
          : { ...diff(command.path), kind: "partial", patch },
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const container = () =>
      screen
        .getByRole("region", { name: "Commit file diff" })
        .element()
        .querySelector("diffs-container");
    const content = () => container()?.shadowRoot?.textContent;
    const expander = () =>
      page
        .elementLocator(container() as HTMLElement)
        .getByRole("button")
        .first();
    await expect.poll(container).not.toBeNull();
    await expander().click();
    await expect.poll(content).toContain("row12");
    expect(content()).not.toContain("row11");
    await expander().click({ modifiers: ["Shift"] });
    await expect.poll(content).toContain("row01");
  });

  it("reveals hidden lines from the keyboard and keeps focus on the control", async () => {
    const rows = (changed: string) =>
      Array.from({ length: 60 }, (_, index) =>
        index === 44 ? changed : `row${String(index + 1).padStart(2, "0")}`,
      ).join("\n");
    const { screen, grid } = await fixture({
      diff: (command) => ({
        ...diff(command.path),
        kind: "text",
        before: `${rows("old")}\n`,
        after: `${rows("new")}\n`,
        patch:
          "--- src/first.bin\n+++ src/first.bin\n@@ -42,7 +42,7 @@\n row42\n row43\n row44\n-old\n+new\n row46\n row47\n row48\n",
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const shadow = () =>
      screen
        .getByRole("region", { name: "Commit file diff" })
        .element()
        .querySelector("diffs-container")?.shadowRoot;
    const above = () =>
      shadow()?.querySelector<HTMLElement>('[aria-label="Show lines above"]');
    await expect.poll(above).toBeTruthy();
    above()?.focus();

    await userEvent.keyboard("{Enter}");
    await expect.poll(() => shadow()?.textContent).toContain("row32");
    expect(shadow()?.textContent).not.toContain("row31");
    await expect
      .poll(() => shadow()?.activeElement?.ariaLabel)
      .toBe("Show lines above");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await expect.poll(() => shadow()?.textContent).toContain("row01");
  });

  it("opens from a double click, follows selection, and closes with focus restored", async () => {
    const { screen, grid, client } = await fixture();
    const row = grid.getByRole("row", { name: /^Commit 0,/ });
    await row.dblClick();
    await expect
      .element(screen.getByRole("region", { name: "Commit details" }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Details", exact: true }).click();
    await expect
      .element(screen.getByText("Full body.", { exact: false }))
      .toBeVisible();
    await expect.element(row).toBeVisible();
    await expect.element(row).toHaveAttribute("aria-selected", "true");
    await grid.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect
      .poll(() => client.inspect)
      .toHaveBeenLastCalledWith(
        expect.objectContaining({ oid: historyOid(1) }),
      );
    await screen
      .getByRole("button", { name: "Close Commit details tab" })
      .click();
    await expect
      .element(screen.getByRole("region", { name: "Commit details" }))
      .not.toBeInTheDocument();
    await expect.element(grid).toHaveFocus();
    await expect
      .element(grid.getByRole("row", { name: /^Commit 1,/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("enters the details with Enter and returns to the graph with Escape", async () => {
    const { screen, grid, signatures } = await fixture();
    signatures.set(historyOid(1), verifiedSignature());
    await grid.getByRole("row", { name: /^Commit 1,/ }).click();

    await userEvent.keyboard("{Enter}");

    await expect
      .element(screen.getByRole("tab", { name: "Commit details" }))
      .toHaveFocus();
    const signature = screen.getByRole("button", {
      name: "Signature: Verified",
    });
    await signature.click();
    const popup = screen.getByText("Signed by", { exact: false });
    await expect.element(popup).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(popup).not.toBeInTheDocument();
    await expect.element(signature).toHaveFocus();

    await userEvent.keyboard("{Escape}");

    await expect.element(grid).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(grid.getByRole("row", { name: /^Commit 2,/ }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("uncovers the graph with Escape when the details cover it", async () => {
    const { screen, grid } = await fixture();
    await grid.getByRole("row", { name: /^Commit 1,/ }).click();
    await userEvent.keyboard("{Enter}");
    await screen.getByRole("button", { name: "Expand side panel" }).click();
    await expect.element(grid).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");

    await expect.element(grid).toHaveFocus();
    await expect
      .element(screen.getByRole("button", { name: "Expand side panel" }))
      .toBeVisible();
  });

  it("keeps the search in a file when the details are expanded", async () => {
    const { screen } = await fixture(
      {
        inspect: (command) => ({
          ...details(command.oid),
          files: ["a.ts", "b.ts"].map((path) => changedFile(path)),
        }),
        diff: ({ path }) => ({
          ...diff(path),
          kind: "partial",
          patch: `--- ${path}\n+++ ${path}\n@@ -1,1 +1,1 @@\n-a\n+needle\n`,
        }),
      },
      {
        tabs: ["commit"],
        active: "commit",
        open: true,
        inputs: { commit: historyOid(0) },
        widths: { sidebar: 16, panel: 24 },
      },
    );
    await screen.getByRole("button", { name: "View options" }).click();
    await screen.getByRole("menuitem", { name: /^Find/ }).click();
    const find = screen.getByRole("textbox", { name: "Find in file" });
    await find.fill("needle");

    await screen.getByRole("button", { name: "Expand side panel" }).click();

    await expect
      .element(screen.getByRole("region", { name: "Changed files" }))
      .toBeVisible();
    await expect.element(find).toHaveValue("needle");
  });

  it("steps to a parent in the details and the graph together", async () => {
    const { screen, grid } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await screen.getByRole("button", { name: "Details", exact: true }).click();

    await screen
      .getByRole("button", {
        name: `Open commit ${historyOid(2).slice(0, 8)}`,
      })
      .first()
      .click();

    await expect
      .element(
        screen.getByRole("heading", { name: `Message ${historyOid(2)}` }),
      )
      .toBeVisible();
    await expect
      .element(grid.getByRole("row", { name: /^Commit 2,/ }))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByRole("tab", { name: "Commit details" }))
      .toHaveFocus();
  });

  it("opens through the context menu and restores the prior tab and its state", async () => {
    const { screen, grid } = await fixture(
      {},
      { tabs: ["changes"], active: "changes", open: true },
    );
    await screen
      .getByRole("textbox", { name: "Working draft" })
      .fill("Unsaved selection state");
    await grid
      .getByRole("row", { name: /^Commit 0,/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Open details" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Commit details", exact: true }))
      .toBeVisible();
    await screen
      .getByRole("button", { name: "Close Commit details tab" })
      .click();
    await expect
      .element(screen.getByRole("textbox", { name: "Working draft" }))
      .toHaveValue("Unsaved selection state");
    await expect.element(grid).toHaveFocus();
  });

  it("narrows a code search match to its files until all files are shown", async () => {
    const { screen, client } = await fixture(
      {},
      {
        tabs: ["commit"],
        active: "commit",
        open: true,
        inputs: {
          commit: {
            oid: historyOid(0),
            match: {
              _tag: "Changes",
              text: "needle",
              paths: ["src/second.bin"],
            },
          },
        },
      },
    );
    const files = screen.getByRole("region", { name: "Changed files" });

    const all = screen.getByRole("button", { name: "Show all 2 files" });
    await expect.element(all).toHaveTextContent("Show all 2 files");
    await expect.element(files).not.toBeInTheDocument();
    await expect
      .poll(() => client.diff)
      .toHaveBeenLastCalledWith(
        expect.objectContaining({ path: "src/second.bin" }),
      );
    await all.click();
    await expect
      .element(files.getByRole("button", { name: /^src\/first.bin/ }))
      .toBeVisible();
    await expect
      .element(files.getByRole("button", { name: /^src\/second.bin/ }))
      .toHaveFocus();
  });

  it("opens a changed-lines match at its changed line and keeps the commit's totals", async () => {
    const lines = Array.from({ length: 600 }, (_, index) =>
      index === 9 ? "needle kept" : `row${index + 1}`,
    );
    const after = lines.with(550, "a Needle added");
    const { screen } = await fixture(
      {
        inspect: (command) => ({
          ...details(command.oid),
          files: ["src/first.ts", "src/second.ts"].map((path) => ({
            ...changedFile(path),
            lines: { added: 4, removed: 3 },
          })),
        }),
        diff: (command) => ({
          ...diff(command.path),
          kind: "text",
          before: `${lines.join("\n")}\n`,
          after: `${after.join("\n")}\n`,
          patch: `--- ${command.path}\n+++ ${command.path}\n@@ -1,600 +1,600 @@\n${lines
            .map((line, index) =>
              index === 550 ? `-${line}\n+${after[index]}` : ` ${line}`,
            )
            .join("\n")}\n`,
        }),
      },
      openedOn({ _tag: "Changes", text: "needle", paths: ["src/second.ts"] }),
    );
    const current = () =>
      [...(CSS.highlights.get("diff-find-current") ?? [])].map(String);
    const hit = () =>
      screen
        .getByRole("region", { name: "Commit file diff" })
        .element()
        .querySelector("diffs-container")
        ?.shadowRoot?.querySelector<HTMLElement>(
          '[data-line="551"][data-line-type="change-addition"]',
        ) ?? null;
    await expect.poll(hit).not.toBeNull();
    await expect
      .element(page.elementLocator(hit() as HTMLElement))
      .toBeInViewport();
    await expect.poll(current).toEqual(["Needle"]);
    await expect
      .element(
        screen
          .getByRole("region", { name: "Commit details" })
          .getByText("+8", { exact: true }),
      )
      .toBeVisible();
    await screen.getByRole("button", { name: "View options" }).click();
    await screen.getByRole("menuitem", { name: /^Find/ }).click();
    await expect
      .element(screen.getByRole("textbox", { name: "Find in file" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Show all 2 files" }))
      .toBeVisible();
  });

  it("marks a changed-lines match in every matching file and the current one stronger", async () => {
    saveNewUi(true);
    const { screen } = await fixture(
      {
        inspect: (command) => ({
          ...details(command.oid),
          files: ["a.ts", "b.ts"].map((path) => changedFile(path)),
        }),
        diff: ({ path }) => ({
          ...diff(path),
          kind: "partial",
          patch: `--- ${path}\n+++ ${path}\n@@ -1,1 +1,1 @@\n-a\n+needle\n`,
        }),
      },
      openedOn({ _tag: "Changes", text: "needle", paths: ["a.ts", "b.ts"] }),
    );
    const marked = (name: string) => CSS.highlights.get(name)?.size;

    await expect
      .element(screen.getByRole("article", { name: "b.ts" }))
      .toBeVisible();
    await expect.poll(() => marked("diff-find")).toBe(1);
    await expect.poll(() => marked("diff-find-current")).toBe(1);
  });

  it("shows only the files of a chosen folder until a file is chosen", async () => {
    saveNewUi(true);
    saveDiffPreferences({ commitTree: true });
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: ["a/one.bin", "b/two.bin", "b/three.bin"].map((path) =>
          changedFile(path),
        ),
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await screen.getByRole("button", { name: "Files pane" }).click();
    const article = (name: string) => screen.getByRole("article", { name });
    await screen.getByRole("button", { name: "Folder b/" }).click();

    await expect.element(article("b/two.bin")).toBeVisible();
    await expect.element(article("a/one.bin")).not.toBeInTheDocument();

    await screen.getByRole("button", { name: /^Files pane/ }).click();
    await screen.getByRole("button", { name: "b/two.bin" }).click();

    await expect.element(article("a/one.bin")).toBeInTheDocument();
  });

  it("compares a changed-lines match with whitespace until asked not to", async () => {
    saveDiffPreferences({ hideWhitespace: true });
    const { screen, client } = await fixture(
      {},
      openedOn({ _tag: "Changes", text: "needle", paths: ["src/second.bin"] }),
    );
    const read = () => client.diff.mock.lastCall?.[0];
    await expect.poll(() => read()?.path).toBe("src/second.bin");
    expect(read()?.ignoreWhitespace).toBeUndefined();

    await screen.getByRole("button", { name: "Show all 2 files" }).click();
    await screen.getByRole("button", { name: "src/first.bin" }).click();
    await expect
      .poll(read)
      .toMatchObject({ path: "src/first.bin", ignoreWhitespace: true });
  });

  it("restores the only file of a commit from its heading", async () => {
    const { screen, grid, restores } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: [changedFile("only.bin")],
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await screen.getByRole("button", { name: "only.bin actions" }).click();
    await expect
      .element(screen.getByRole("button", { name: /^Files pane/ }))
      .not.toBeInTheDocument();
    await screen.getByRole("menuitem", { name: "Restore" }).click();
    await screen
      .getByRole("menuitem", { name: "This commit", exact: true })
      .hover();
    await expect
      .element(screen.getByText("Working tree after restore"))
      .toBeVisible();
    await screen
      .getByRole("menuitem", { name: "This commit", exact: true })
      .click();

    await expect.poll(() => restores.at(-1)?.paths).toEqual(["only.bin"]);
    await expect
      .element(screen.getByText("Working tree after restore"))
      .not.toBeInTheDocument();
  });

  it("opens the file still selected in a closed folder when the open one leaves", async () => {
    saveDiffPreferences({ commitTree: true });
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: [changedFile("a/one.bin"), changedFile("b/two.bin")],
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const one = screen.getByRole("button", { name: "a/one.bin", exact: true });
    const two = screen.getByRole("button", { name: "b/two.bin", exact: true });
    await two.click();
    await one.click({ modifiers: ["Control"] });
    await two.click({ modifiers: ["Control"] });
    await two.click({ modifiers: ["Control"] });
    await screen.getByRole("button", { name: "Folder b/" }).click();
    await expect.element(two).not.toBeInTheDocument();

    await one.click({ modifiers: ["Control"] });

    await expect.element(two).toHaveAttribute("aria-pressed", "true");
    await expect.element(one).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps several files selected while the menu of a changed-lines match is used", async () => {
    const { screen, restores } = await fixture(
      {
        inspect: (command) => ({
          ...details(command.oid),
          files: ["a.bin", "b.bin", "c.bin"].map((path) => changedFile(path)),
        }),
      },
      openedOn({ _tag: "Changes", text: "needle", paths: ["a.bin", "b.bin"] }),
    );
    const files = screen.getByRole("region", { name: "Changed files" });
    await files.getByRole("button", { name: /^a.bin/ }).click();
    const second = files.getByRole("button", { name: /^b.bin/ });
    await second.click({ modifiers: ["Control"] });
    await second.click({ button: "right" });
    await screen.getByRole("menuitem", { name: /^Restore/ }).click();
    await screen.getByRole("menuitem", { name: "Before this commit" }).hover();
    await expect
      .element(screen.getByText("Working tree after restore"))
      .toBeVisible();
    await screen
      .getByRole("menuitem", { name: "This commit", exact: true })
      .click();
    await expect.poll(() => restores).toHaveLength(1);
    expect(restores[0]?.paths).toEqual(["a.bin", "b.bin"]);
  });

  it("shows a matching file's diff while filtering and returns to the open file after", async () => {
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: Array.from({ length: 9 }, (_, index) =>
          changedFile(`file${index}.bin`),
        ),
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const files = screen.getByRole("region", { name: "Changed files" });
    const first = files.getByRole("button", { name: /^file0/ });
    const second = files.getByRole("button", { name: /^file5/ });
    await expect.element(first).toHaveAttribute("aria-pressed", "true");
    const filter = screen.getByLabelText("Filter changed files");
    await filter.fill("file5");
    await expect.element(second).toHaveAttribute("aria-pressed", "true");
    await expect.element(filter).toHaveFocus();
    await filter.fill("");
    await expect.element(first).toHaveAttribute("aria-pressed", "true");
  });

  it("shows no diff to act on while the filter excludes every file", async () => {
    saveNewUi(true);
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: Array.from({ length: 9 }, (_, index) =>
          changedFile(`file${index}.bin`),
        ),
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const diff = screen.getByRole("region", { name: "Commit file diffs" });
    await expect.element(diff).toBeVisible();
    const article = screen.getByRole("article", { name: "file0.bin" });
    await expect.element(article).toBeVisible();
    await screen.getByRole("button", { name: "Files pane" }).click();
    await screen.getByLabelText("Filter changed files").fill("nothing like it");

    await screen.getByRole("button", { name: "Files pane" }).click();

    await expect.element(diff).toMatchTextContent(/No matching files/);
    await expect.element(article).not.toBeInTheDocument();
  });

  it("leaves the hunk keys to the search field", async () => {
    const { screen, grid } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const first = screen.getByRole("button", { name: "src/first.bin" });
    await expect.element(first).toHaveAttribute("aria-pressed", "true");
    const outside = document.createElement("input");
    document.body.append(outside);
    outside.focus();

    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    outside.remove();

    await expect.element(first).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the open file and focuses it when a changed-lines match shows all files", async () => {
    const paths = ["a.ts", "b.ts", "c.ts"];
    const { screen } = await fixture(
      {
        inspect: (command) => ({
          ...details(command.oid),
          files: paths.map((path) => changedFile(path)),
        }),
      },
      openedOn({ _tag: "Changes", text: "needle", paths: ["b.ts", "c.ts"] }),
    );
    const files = screen.getByRole("region", { name: "Changed files" });
    const file = files.getByRole("button", { name: /^b.ts/ });
    await expect.element(file).toHaveAttribute("aria-pressed", "true");
    await expect.element(screen.getByText("2 of 3 files")).toBeVisible();

    await screen.getByRole("button", { name: "Clear search filter" }).click();

    await expect
      .element(files.getByRole("button", { name: /^a.ts/ }))
      .toBeVisible();
    await expect.element(file).toHaveAttribute("aria-pressed", "true");
    await expect.element(file).toHaveFocus();
  });

  it("opens a new match of the same commit without the filter and hunk of before", async () => {
    const lines = Array.from({ length: 60 }, (_, index) => `row${index + 1}`);
    const changed = lines.with(9, "needle one").with(49, "two");
    const { screen, openMatch } = await fixture(
      {
        inspect: (command) => ({
          ...details(command.oid),
          files: Array.from({ length: 9 }, (_, index) =>
            changedFile(`file${index}.ts`),
          ),
        }),
        diff: (command) => ({
          ...diff(command.path),
          kind: "text",
          before: `${lines.join("\n")}\n`,
          after: `${changed.join("\n")}\n`,
          patch: `--- a\n+++ b\n@@ -10 +10 @@\n-row10\n+needle one\n@@ -50 +50 @@\n-row50\n+two\n`,
        }),
      },
      openedOn({ _tag: "Message", text: "message" }),
    );
    const files = screen.getByRole("region", { name: "Changed files" });
    await screen.getByLabelText("Filter changed files").fill("file1");
    const next = screen.getByRole("button", { name: "Next hunk" });
    await next.click();
    await next.click();
    await expect.element(screen.getByText("Hunk 2/2")).toBeVisible();

    openMatch({
      _tag: "Changes",
      text: "needle",
      paths: ["file1.ts", "file2.ts"],
    });

    await expect
      .element(files.getByRole("button", { name: /^file2/ }))
      .toBeVisible();
    await expect.element(screen.getByText("Hunk 1/2")).toBeVisible();

    await screen.getByRole("button", { name: "Clear search filter" }).click();
    await expect
      .element(files.getByRole("button", { name: /^file3/ }))
      .toBeVisible();
    await expect.element(screen.getByText("Hunk 1/2")).toBeVisible();
  });

  it("restores only a folder's files from its menu while all files are selected", async () => {
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: ["a/one.bin", "a/two.bin", "b/three.bin"].map((path) =>
          changedFile(path, "M", null, { added: path.length, removed: 0 }),
        ),
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await screen.getByRole("button", { name: "Tree view" }).click();
    const files = screen.getByRole("region", { name: "Changed files" });
    await files.getByText("+11", { exact: true }).click();
    await expect
      .element(files.getByRole("button", { name: "b/three.bin" }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Control>}a{/Control}");
    await expect
      .element(files.getByRole("button", { name: "b/three.bin" }))
      .toHaveAttribute("aria-pressed", "true");

    await files
      .getByRole("button", { name: "Folder a/" })
      .click({ button: "right" });

    await expect
      .element(screen.getByRole("menuitem", { name: /^Restore/ }))
      .toBeVisible();
  });

  it("selects files that are not next to each other from the keyboard", async () => {
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: ["a.bin", "b.bin", "c.bin"].map((path) => changedFile(path)),
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const files = screen.getByRole("region", { name: "Changed files" });
    const row = (name: string) => files.getByRole("button", { name });
    await row("a.bin").click();

    await userEvent.keyboard("{Control>}{ArrowDown}{ArrowDown} {/Control}");

    await expect.element(row("c.bin")).toHaveFocus();
    await expect.element(row("a.bin")).toHaveAttribute("aria-pressed", "true");
    await expect.element(row("b.bin")).toHaveAttribute("aria-pressed", "false");
    await expect.element(row("c.bin")).toHaveAttribute("aria-pressed", "true");
  });

  it("opens a shown file when the open one leaves a filtered selection", async () => {
    const { screen, grid } = await fixture({
      inspect: (command) => ({
        ...details(command.oid),
        files: Array.from({ length: 9 }, (_, index) =>
          changedFile(`${index === 0 ? "hidden" : "file"}${index}.bin`),
        ),
      }),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const files = screen.getByRole("region", { name: "Changed files" });
    const row = (name: string) =>
      files.getByRole("button", { name: `${name}.bin`, exact: true });
    await row("hidden0").click();
    await row("file1").click({ modifiers: ["Control"] });
    await row("file2").click({ modifiers: ["Control"] });
    await screen.getByLabelText("Filter changed files").fill("file");
    await expect.element(row("file1")).toHaveAttribute("aria-pressed", "true");

    await row("file1").click({ modifiers: ["Control"] });

    await expect.element(row("file1")).toHaveAttribute("aria-pressed", "false");
    await expect.element(row("file2")).toHaveFocus();
    await expect
      .element(screen.getByRole("region", { name: "Commit file diff" }))
      .toMatchTextContent("file2.bin");
  });

  it("shows the file tree in place of the diff on a narrow panel", async () => {
    const { screen, client } = await fixture(
      {},
      {
        tabs: ["commit"],
        active: "commit",
        open: true,
        inputs: { commit: historyOid(0) },
        widths: { sidebar: 16, panel: 24 },
      },
    );
    const files = screen.getByRole("region", { name: "Changed files" });
    const diff = screen.getByRole("region", { name: "Commit file diff" });
    const toggle = screen.getByRole("button", { name: "Files pane" });

    await expect.element(diff).toBeVisible();
    await expect.element(files).not.toBeInTheDocument();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.click();
    await expect.element(files).toBeVisible();
    await expect
      .element(
        screen.getByRole("region", {
          name: "Commit file diff",
          includeHidden: true,
        }),
      )
      .not.toBeVisible();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    await expect.element(toggle).toHaveFocus();

    await files.getByRole("button", { name: /^src\/second.bin/ }).click();
    await expect.element(diff).toBeVisible();
    await expect.element(files).not.toBeInTheDocument();
    await expect.element(toggle).toHaveFocus();
    await expect
      .poll(() => client.diff)
      .toHaveBeenLastCalledWith(
        expect.objectContaining({ path: "src/second.bin" }),
      );
  });

  it("keeps the narrow file tree open while a file's menu is used", async () => {
    const { screen } = await fixture(
      {},
      {
        tabs: ["commit"],
        active: "commit",
        open: true,
        inputs: { commit: historyOid(0) },
        widths: { sidebar: 16, panel: 24 },
      },
    );
    await screen.getByRole("button", { name: "Files pane" }).click();
    const files = screen.getByRole("region", { name: "Changed files" });
    const second = files.getByRole("button", { name: /^src\/second.bin/ });

    await second.click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Restore" }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(files).toBeVisible();
    await expect.element(second).toHaveAttribute("aria-pressed", "true");
  });

  it("drops the actions that need the server from an open menu once it is gone", async () => {
    const { screen, grid, connect } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const second = screen.getByRole("button", { name: /^src\/second.bin/ });
    await screen.getByRole("button", { name: /^src\/first.bin/ }).click();
    await second.click({ modifiers: ["Control"] });
    await second.click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Restore" }))
      .toBeVisible();

    await connect(false);

    await expect
      .element(screen.getByRole("menuitem", { name: "Restore" }))
      .not.toBeInTheDocument();
  });

  it("hides the file tree beside the diff on a wide panel", async () => {
    const { screen } = await fixture(
      {},
      {
        tabs: ["commit"],
        active: "commit",
        open: true,
        inputs: { commit: historyOid(0) },
        widths: { sidebar: 16, panel: 36 },
      },
    );
    const files = screen.getByRole("region", { name: "Changed files" });
    const diff = screen.getByRole("region", { name: "Commit file diff" });
    const toggle = screen.getByRole("button", { name: "Files pane" });

    await expect.element(files).toBeVisible();
    await expect.element(diff).toBeVisible();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");

    await toggle.click();
    await expect.element(files).not.toBeInTheDocument();
    await expect.element(diff).toBeVisible();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("reads a renamed file's diff from its previous path", async () => {
    const { screen, grid, client } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await screen.getByRole("button", { name: /^src\/second.bin/ }).click();
    await expect
      .poll(() => client.diff)
      .toHaveBeenLastCalledWith(
        expect.objectContaining({
          path: "src/second.bin",
          previousPath: "old.bin",
        }),
      );
  });

  it("keeps the shown commit until the next one is read", async () => {
    const next = Promise.withResolvers<Details>();
    const { screen, grid } = await fixture({
      inspect: (command) =>
        command.oid === historyOid(1) ? next.promise : details(command.oid),
    });
    const shown = screen.getByRole("region", { name: "Commit details" });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await expect.element(shown).toMatchTextContent(`Message ${historyOid(0)}`);

    await grid.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect.element(shown).toHaveAttribute("aria-busy", "true");
    await expect.element(shown).toMatchTextContent(`Message ${historyOid(0)}`);

    next.resolve(details(historyOid(1)));
    await expect.element(shown).toMatchTextContent(`Message ${historyOid(1)}`);
  });

  it("discards late metadata and file responses after selection changes", async () => {
    let completed = 0;
    let resolveDetails: (value: Details) => void = () => {};
    let resolveDiff: (value: ChangeDiff) => void = () => {};
    const pendingDetails = new Promise<Details>((resolve) => {
      resolveDetails = resolve;
    });
    const pendingDiff = new Promise<ChangeDiff>((resolve) => {
      resolveDiff = resolve;
    });
    const { screen, grid } = await fixture({
      inspect: (command) =>
        command.oid === historyOid(0)
          ? pendingDetails.then((value) => {
              completed++;
              return value;
            })
          : details(command.oid),
      diff: (command) =>
        command.path === "src/first.bin"
          ? pendingDiff.then((value) => {
              completed++;
              return value;
            })
          : diff(command.path, 222),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await expect.element(screen.getByText("Loading commit…")).toBeVisible();
    await grid.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect
      .element(screen.getByRole("button", { name: /^src\/second.bin/ }))
      .toBeVisible();
    await screen.getByRole("button", { name: /^src\/second.bin/ }).click();
    await expect.element(screen.getByText("10 B → 222 B")).toBeVisible();
    resolveDetails(details());
    resolveDiff(diff("src/first.bin", 999));
    await expect.poll(() => completed).toBe(2);
    await expect
      .element(screen.getByRole("region", { name: "Commit details" }))
      .toMatchTextContent(`Message ${historyOid(1)}`);
    await expect
      .element(screen.getByRole("region", { name: "Commit file diff" }))
      .toMatchTextContent("10 B → 222 B");
    await expect
      .element(screen.getByText("10 → 999 bytes"))
      .not.toBeInTheDocument();
  });
});

it("loads the file selected while disconnected when the connection resumes", async () => {
  const { screen, grid, client, connect } = await fixture();
  await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
  await expect.poll(() => vi.mocked(client.diff).mock.calls.length).toBe(1);
  await connect(false);
  await screen.getByRole("button", { name: /^src\/second.bin/ }).click();
  expect(client.diff).toHaveBeenCalledTimes(1);
  await connect(true);
  await expect
    .poll(() => vi.mocked(client.diff).mock.calls.at(-1)?.[0].path)
    .toBe("src/second.bin");
  await expect
    .element(screen.getByRole("region", { name: "Commit file diff" }))
    .toHaveAttribute("aria-busy", "false");
});

it("preserves the restored inspector target across connection-driven graph notifications", async () => {
  const { screen, client, connect } = await fixture(
    {},
    {
      tabs: ["commit"],
      active: "commit",
      open: true,
      inputs: { commit: historyOid(1) },
    },
  );
  await expect
    .element(screen.getByRole("button", { name: /^src\/second.bin/ }))
    .toBeVisible();
  await screen.getByRole("button", { name: /^src\/second.bin/ }).click();
  await connect(false);
  await connect(true);
  await expect
    .element(screen.getByRole("region", { name: "Commit details" }))
    .toMatchTextContent(`Message ${historyOid(1)}`);
  await expect
    .element(screen.getByRole("button", { name: /^src\/second.bin/ }))
    .toHaveAttribute("aria-pressed", "true");
  expect(client.inspect).toHaveBeenCalledTimes(1);
});

describe("restoring files from a commit", () => {
  it("previews, restores and undoes the selected files from before the commit", async () => {
    const { screen, grid, previews, restores, undone } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await screen.getByRole("button", { name: /^src\/first.bin/ }).click();
    await screen
      .getByRole("button", { name: /^src\/second.bin/ })
      .click({ modifiers: ["Control"] });
    await screen
      .getByRole("button", { name: /^src\/second.bin/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Restore" }).click();
    await screen.getByRole("menuitem", { name: "Before this commit" }).hover();
    await expect
      .element(screen.getByText("Working tree after restore"))
      .toBeVisible();
    expect(previews.at(-1)).toMatchObject({
      source: "parent",
      path: "src/second.bin",
      parentOid: historyOid(1),
    });
    await screen.getByRole("menuitem", { name: "Before this commit" }).click();
    await expect.poll(() => restores).toHaveLength(1);
    expect(restores[0]).toMatchObject({
      oid: historyOid(0),
      parentOid: historyOid(1),
      source: "parent",
      paths: ["src/first.bin", "src/second.bin", "old.bin"],
    });
    await expect.element(screen.getByText("Restored 2 files")).toBeVisible();
    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => undone).toEqual([discardedChanges()]);
    await expect
      .element(screen.getByText("Working tree after restore"))
      .not.toBeInTheDocument();
  });

  it("previews and restores the row right-clicked beside its name", async () => {
    const { screen, grid, previews, restores } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const second = screen.getByRole("button", { name: /^src\/second.bin/ });
    await expect.element(second).toBeVisible();
    const row = second.element().parentElement as HTMLElement;
    await userEvent.click(row, {
      button: "right",
      position: { x: row.clientWidth - 6, y: row.clientHeight / 2 },
    });
    await screen.getByRole("menuitem", { name: "Restore" }).click();
    await screen.getByRole("menuitem", { name: "Before this commit" }).hover();
    await expect.poll(() => previews.at(-1)?.path).toBe("src/second.bin");
    await screen.getByRole("menuitem", { name: "Before this commit" }).click();
    await expect.poll(() => restores).toHaveLength(1);
    expect(restores[0]?.paths).toEqual(["src/second.bin", "old.bin"]);
    await expect.element(second).toHaveAttribute("aria-pressed", "true");
  });

  it("restores exactly the highlighted rows after deselecting the open file", async () => {
    const { screen, grid, restores } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const first = screen.getByRole("button", { name: /^src\/first.bin/ });
    const second = screen.getByRole("button", { name: /^src\/second.bin/ });
    await second.click({ modifiers: ["Control"] });
    await first.click({ modifiers: ["Control"] });
    await expect.element(first).toHaveAttribute("aria-pressed", "false");
    await expect.element(second).toHaveAttribute("aria-pressed", "true");
    await second.click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Restore" }).click();
    await screen
      .getByRole("menuitem", { name: "This commit", exact: true })
      .click();
    await expect.poll(() => restores).toHaveLength(1);
    expect(restores[0]?.paths).toEqual(["src/second.bin", "old.bin"]);
  });

  it("selects every file from the keyboard and restores them together", async () => {
    const { screen, grid, restores } = await fixture();
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    const second = screen.getByRole("button", { name: /^src\/second.bin/ });
    await second.click();
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    await expect
      .element(screen.getByRole("button", { name: /^src\/first.bin/ }))
      .toHaveAttribute("aria-pressed", "true");
    await second.click({ button: "right" });
    await screen.getByRole("menuitem", { name: /^Restore/ }).click();
    await screen
      .getByRole("menuitem", { name: "This commit", exact: true })
      .click();
    await expect.poll(() => restores).toHaveLength(1);
    expect(restores[0]?.paths).toEqual([
      "src/first.bin",
      "src/second.bin",
      "old.bin",
    ]);
  });

  it("asks before replacing uncommitted edits and sends the confirmed fingerprint", async () => {
    const { screen, grid, overwrites, restores } = await fixture();
    overwrites.push({
      _tag: "RestoreOverwrites",
      paths: ["src/first.bin"],
      count: 1,
      fingerprint: "f".repeat(64),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    (
      screen
        .getByRole("button", { name: /^src\/first.bin/ })
        .element() as HTMLElement
    ).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen.getByRole("menuitem", { name: "Restore" }).click();
    await screen
      .getByRole("menuitem", { name: "This commit", exact: true })
      .click();
    const confirmation = screen.getByRole("alertdialog", {
      name: "Replace uncommitted edits in src/first.bin?",
    });
    await expect.element(confirmation).toBeVisible();
    await screen.getByRole("button", { name: "Replace and restore" }).click();
    await expect.element(confirmation).not.toBeInTheDocument();
    expect(restores).toEqual([
      expect.objectContaining({ source: "commit", paths: ["src/first.bin"] }),
      expect.objectContaining({
        source: "commit",
        paths: ["src/first.bin"],
        overwrite: "f".repeat(64),
      }),
    ]);
  });

  it("drops the question when another commit is selected", async () => {
    const parentOid = "c".repeat(40);
    const { screen, grid, overwrites, restores } = await fixture({
      inspect: ({ oid }) => details(oid, parentOid),
    });
    overwrites.push({
      _tag: "RestoreOverwrites",
      paths: ["src/first.bin"],
      count: 1,
      fingerprint: "f".repeat(64),
    });
    await grid.getByRole("row", { name: /^Commit 0,/ }).dblClick();
    await screen
      .getByRole("button", { name: /^src\/first.bin/ })
      .click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Restore" }).click();
    await screen.getByRole("menuitem", { name: "Before this commit" }).click();
    const confirmation = screen.getByRole("alertdialog");
    await expect.element(confirmation).toBeVisible();

    await grid.getByRole("row", { name: /^Commit 1,/ }).click();
    await expect.element(confirmation).not.toBeInTheDocument();
    await grid.getByRole("row", { name: /^Commit 0,/ }).click();

    await expect
      .element(screen.getByText(`Message ${historyOid(0)}`))
      .toBeVisible();
    await expect.element(confirmation).not.toBeInTheDocument();
    expect(restores).toHaveLength(1);
  });
});

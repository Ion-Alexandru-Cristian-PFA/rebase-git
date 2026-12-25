import { beforeEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestPanel,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";

describe("workspace panel", () => {
  beforeEach(() => localStorage.clear());

  it("asks before closing the tab of an edited rebase plan", async () => {
    const scope = workspacePanelScope();
    const commit = "a".repeat(40);
    saveWorkspacePanel(scope, {
      tabs: ["rebase", "files"],
      active: "rebase",
      open: true,
      inputs: {
        rebase: editedPlan(commit),
      },
    });
    await render(
      <div className="dark" style={{ width: 1200, height: 600 }}>
        <TestWorkspacePanel scope={scope}>
          <TestPanel contents={{ rebase: null, files: <p>Files</p> }} />
        </TestWorkspacePanel>
      </div>,
    );
    const tab = page.getByRole("tab", { name: "Rebase plan" });
    await tab.click();

    await userEvent.keyboard("{Delete}");
    const question = page.getByRole("alertdialog", {
      name: "Discard this plan?",
    });
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect.element(tab).toBeVisible();
    await page.getByRole("button", { name: "Close Rebase plan tab" }).click();
    await question.getByRole("button", { name: "Discard" }).click();

    await expect.element(tab).not.toBeInTheDocument();
  });

  it("closes a tab on middle click and the others from its menu, keeping unsaved edits", async () => {
    const historyTab = "history:a.ts";
    const scope = workspacePanelScope();
    const commit = "a".repeat(40);
    saveWorkspacePanel(scope, {
      tabs: ["rebase", "files", "reflog", historyTab],
      active: "rebase",
      open: true,
      inputs: {
        rebase: editedPlan(commit),
        [historyTab]: { _tag: "FileHistory", path: "a.ts" },
      },
    });
    await render(
      <div className="dark" style={{ width: 1200, height: 600 }}>
        <TestWorkspacePanel scope={scope}>
          <TestPanel
            contents={{
              rebase: null,
              files: <p>Files</p>,
              reflog: <p>Reflog</p>,
              history: <p>History</p>,
            }}
          />
        </TestWorkspacePanel>
      </div>,
    );
    const names = () =>
      page
        .getByRole("tab")
        .elements()
        .map((tab) => tab.getAttribute("aria-label"));
    await page.getByRole("tab", { name: "Reflog" }).click({ button: "middle" });
    await expect.poll(names).toEqual(["Rebase plan", "Files", "History: a.ts"]);

    await page.getByRole("tab", { name: "Files" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close others" }).click();

    await expect.poll(names).toEqual(["Rebase plan", "Files"]);
    await expect
      .element(page.getByRole("tab", { name: "Files" }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("names every tab by what it shows and keeps it when its icon is clicked", async () => {
    const scope = workspacePanelScope();
    const revision = "a".repeat(40);
    const inputs = {
      "history:a/src/x.ts": { _tag: "FileHistory", path: "a/src/x.ts" },
      "history:b/src/x.ts": { _tag: "FileHistory", path: "b/src/x.ts" },
      "blame:working:a/y.ts": { _tag: "Blame", path: "a/y.ts", revision: null },
      [`blame:${revision}:a/y.ts`]: { _tag: "Blame", path: "a/y.ts", revision },
      "compare:LocalBranch/main...LocalBranch/topic": {
        _tag: "Compare",
        from: { _tag: "LocalBranch", name: "main" },
        to: { _tag: "LocalBranch", name: "topic" },
      },
    };
    saveWorkspacePanel(scope, {
      tabs: Object.keys(inputs),
      active: "history:a/src/x.ts",
      open: true,
      inputs,
    });
    await render(
      <div className="dark" style={{ width: 1400, height: 600 }}>
        <TestWorkspacePanel scope={scope}>
          <TestPanel contents={{ history: null, blame: null, compare: null }} />
        </TestWorkspacePanel>
      </div>,
    );
    const names = (read: (tab: Element) => string | null) =>
      page.getByRole("tab").elements().map(read);
    const expected = [
      "History: a/src/x.ts",
      "History: b/src/x.ts",
      "Blame: y.ts",
      "Blame: y.ts at aaaaaaaa",
      "Compare: main → topic",
    ];
    await expect
      .poll(() => names((tab) => tab.getAttribute("aria-label")))
      .toEqual(expected);
    expect(names((tab) => tab.textContent)).toEqual(expected);

    const other = page.getByRole("tab", { name: "History: b/src/x.ts" });
    await other.click({ position: { x: 12, y: 10 } });
    await expect.element(other).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(other).not.toHaveFocus();
    expect(document.activeElement?.closest("[role=tablist]")).toBeNull();
    await userEvent.keyboard("{Tab}{ArrowRight}{Delete}");

    await expect
      .poll(() => names((tab) => tab.getAttribute("aria-label")))
      .toEqual([
        "History: a/src/x.ts",
        "History: b/src/x.ts",
        "Blame: y.ts",
        "Compare: main → topic",
      ]);
  });

  it("drops unknown saved tabs", async () => {
    const scope = workspacePanelScope();
    saveWorkspacePanel(scope, {
      tabs: ["reflog", "code"],
      active: "code",
      open: true,
    });
    await render(
      <TestWorkspacePanel scope={scope}>
        <TestPanel contents={{ reflog: <p>Reflog</p> }} />
      </TestWorkspacePanel>,
    );

    await expect
      .element(page.getByRole("tab"))
      .toHaveAttribute("aria-label", "Reflog");
  });
});

function editedPlan(commit: string) {
  return {
    id: crypto.randomUUID(),
    head: { branch: "topic", commit },
    ref: "main",
    commit,
    from: false,
    draft: {
      onto: commit,
      rows: [{ commit, action: "drop", subject: "Edited", merge: false }],
      edits: {},
    },
  };
}

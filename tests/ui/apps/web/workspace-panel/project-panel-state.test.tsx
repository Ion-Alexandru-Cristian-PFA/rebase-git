import { beforeEach, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "#tests-support/render.tsx";
import {
  TestPanel,
  TestPanelControls,
  TestWorkspacePanel,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";

beforeEach(() => localStorage.clear());

it("restores all open panel tabs after leaving a project and collapsing its panel", async () => {
  const tree = (project: string) => (
    <div style={{ width: 1000, height: 600 }}>
      <TestWorkspacePanel
        key={project}
        scope={workspacePanelScope({ repositoryId: project })}
      >
        <TestPanelControls />
        <OpenTabs />
        <TestPanel
          contents={{ commit: <p>Commit</p>, reflog: <p>Reflog</p> }}
        />
      </TestWorkspacePanel>
    </div>
  );
  const view = await render(tree("project-a"));
  await page.getByRole("button", { name: "Inspect" }).click();
  await page.getByRole("button", { name: "Open reflog" }).click();
  await expect
    .element(page.getByRole("tab", { name: "Reflog" }))
    .toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Hide details" }).click();

  await view.rerender(tree("project-b"));
  await page.getByRole("button", { name: "Show details" }).click();
  await expect.element(page.getByRole("tab")).not.toBeInTheDocument();

  await view.rerender(tree("project-a"));
  await expect
    .element(page.getByRole("complementary", { name: "Details" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Show details" }).click();
  await expect
    .element(page.getByRole("tab", { name: "Reflog" }))
    .toHaveAttribute("aria-selected", "true");
  await expect
    .element(page.getByRole("tab", { name: "Commit", exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Close Reflog tab" }).click();
  await view.rerender(tree("project-b"));
  await view.rerender(tree("project-a"));
  await expect
    .element(page.getByRole("tab", { name: "Reflog" }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole("tab", { name: "Commit", exact: true }))
    .toHaveAttribute("aria-selected", "true");
});

function OpenTabs() {
  const { dispatch } = useWorkspacePanel();
  return (
    <>
      <button
        type="button"
        onClick={() => dispatch({ type: "open", kind: "commit" })}
      >
        Inspect
      </button>
      <button
        type="button"
        onClick={() => dispatch({ type: "open", kind: "reflog" })}
      >
        Open reflog
      </button>
    </>
  );
}

import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "#tests-support/render.tsx";
import {
  saveWorkspacePanel,
  TestPanel,
  TestPanelControls,
  workspacePanelScope,
} from "#tests-support/workspace-panel.tsx";
import {
  useWorkspacePanel,
  WorkspacePanelProvider,
} from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { WorkspacePanelSessions } from "#web/features/workspace-panel/workspace-panel-sessions.tsx";

it("retains nested scroll coordinates when detached views are shown again", async () => {
  localStorage.clear();
  const scope = (project: string) =>
    workspacePanelScope({
      repositoryId: project,
      worktreePath: `/repo/${project}`,
    });
  for (const project of ["scroll-a", "scroll-b"])
    saveWorkspacePanel(scope(project), {
      tabs: ["reflog"],
      active: "reflog",
      open: true,
    });
  const tree = (project: string, repositoryIds = ["scroll-a", "scroll-b"]) => (
    <div style={{ width: 1000, height: 600 }}>
      <WorkspacePanelSessions repositoryIds={repositoryIds}>
        <WorkspacePanelProvider key={project} scope={scope(project)}>
          <TestPanelControls />
          <OpenReflog />
          <TestPanel
            contents={{
              reflog: (
                <div
                  data-testid={`outer-${project}`}
                  style={{ height: 240, width: 300, overflow: "auto" }}
                >
                  <div style={{ height: 1200, width: 1200, padding: 20 }}>
                    <div
                      data-testid={`inner-${project}`}
                      style={{ height: 100, width: 150, overflow: "auto" }}
                    >
                      <div style={{ height: 900, width: 900 }}>
                        Scrollable panel content
                      </div>
                    </div>
                  </div>
                </div>
              ),
            }}
          />
        </WorkspacePanelProvider>
      </WorkspacePanelSessions>
    </div>
  );
  const view = await render(tree("scroll-a"));
  const outer = page.getByTestId("outer-scroll-a").element() as HTMLElement;
  const inner = page.getByTestId("inner-scroll-a").element() as HTMLElement;
  const shadowHost = document.createElement("div");
  outer.firstElementChild?.append(shadowHost);
  const shadow = shadowHost.attachShadow({ mode: "open" });
  const shadowScroller = document.createElement("div");
  shadowScroller.style.cssText = "width:100px;height:80px;overflow:auto";
  const shadowContent = document.createElement("div");
  shadowContent.style.cssText = "width:900px;height:900px";
  shadowScroller.append(shadowContent);
  shadow.append(shadowScroller);
  shadowScroller.scrollTop = 63;
  shadowScroller.scrollLeft = 29;
  outer.scrollTop = 137;
  outer.scrollLeft = 89;
  inner.scrollTop = 71;
  inner.scrollLeft = 43;
  const positions = () => [
    outer.scrollTop,
    outer.scrollLeft,
    inner.scrollTop,
    inner.scrollLeft,
  ];
  expect(positions()).toEqual([137, 89, 71, 43]);
  await page.getByRole("button", { name: "Hide details" }).click();
  await page.getByRole("button", { name: "Show details" }).click();
  await expect.poll(positions).toEqual([137, 89, 71, 43]);
  expect(page.getByTestId("outer-scroll-a").element()).toBe(outer);
  expect([shadowScroller.scrollTop, shadowScroller.scrollLeft]).toEqual([
    63, 29,
  ]);
  await view.rerender(tree("scroll-b"));
  const other = page.getByTestId("outer-scroll-b").element() as HTMLElement;
  expect(other.scrollTop).toBe(0);
  other.scrollTop = 222;
  other.scrollLeft = 111;
  await view.rerender(tree("scroll-a"));
  await expect.poll(positions).toEqual([137, 89, 71, 43]);
  expect(page.getByTestId("inner-scroll-a").element()).toBe(inner);
  expect([shadowScroller.scrollTop, shadowScroller.scrollLeft]).toEqual([
    63, 29,
  ]);
  await view.rerender(tree("scroll-b"));
  expect([other.scrollTop, other.scrollLeft]).toEqual([222, 111]);
  await page.getByRole("tab", { name: "Reflog" }).click({ button: "middle" });
  await page.getByRole("button", { name: "Open reflog" }).click();
  const reopened = page.getByTestId("outer-scroll-b").element() as HTMLElement;
  expect(reopened).not.toBe(other);
  expect([reopened.scrollTop, reopened.scrollLeft]).toEqual([0, 0]);
  await view.rerender(tree("scroll-b", ["scroll-b"]));
  await view.rerender(tree("scroll-a"));
  const recreated = page.getByTestId("outer-scroll-a").element() as HTMLElement;
  expect(recreated).not.toBe(outer);
  expect([recreated.scrollTop, recreated.scrollLeft]).toEqual([0, 0]);
});

function OpenReflog() {
  const { dispatch } = useWorkspacePanel();
  return (
    <button
      type="button"
      onClick={() => dispatch({ type: "open", kind: "reflog" })}
    >
      Open reflog
    </button>
  );
}

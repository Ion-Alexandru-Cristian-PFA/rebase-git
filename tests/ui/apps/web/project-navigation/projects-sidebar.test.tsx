import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import { catalogEntry, mainPath } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { ProjectsSidebar } from "#web/features/project-navigation/projects-sidebar.tsx";

const ignored = () => undefined;

describe("projects sidebar", () => {
  it("scrolls to the last project of a long collapsed list", async () => {
    const { screen } = await renderProjects({ count: 30 });
    await expect
      .element(screen.getByRole("button", { name: "project-0" }))
      .toBeInViewport();

    await userEvent.wheel(screen.getByRole("button", { name: "project-0" }), {
      delta: { y: 4_000 },
    });

    await expect
      .element(screen.getByRole("button", { name: "project-29" }))
      .toBeInViewport();
  });

  it("brings the open project into view in the rail and in the list", async () => {
    const { screen } = await renderProjects({ count: 30, selected: 20 });
    await expect
      .element(screen.getByRole("button", { name: "project-20" }))
      .toBeInViewport({ ratio: 1 });

    await screen
      .getByRole("button", { name: "Expand Projects sidebar" })
      .click();

    await expect
      .element(screen.getByRole("button", { name: "Open project-20" }))
      .toBeInViewport({ ratio: 1 });
  });

  it("opens a project with a paused operation from its tile and lists the operation from the badge", async () => {
    const { screen, selected } = await renderProjects({
      count: 1,
      paused: true,
    });
    const badge = screen.getByRole("button", {
      name: "Paused Git operations in project-0",
    });
    await expect.element(badge).toBeVisible();

    await screen
      .getByRole("button", { name: "project-0", exact: true })
      .click();
    expect(selected).toHaveBeenLastCalledWith("project-0", undefined);
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();

    await badge.click();
    await screen.getByRole("button", { name: /1 conflict$/ }).click();
    expect(selected).toHaveBeenLastCalledWith("project-0", mainPath);
  });

  it("keeps the keyboard on the sidebar as it expands, closes projects and collapses", async () => {
    const { screen } = await renderProjects({ count: 2 });
    await screen
      .getByRole("button", { name: "Expand Projects sidebar" })
      .click();
    const collapse = screen.getByRole("button", {
      name: "Collapse Projects sidebar",
    });
    await expect.element(collapse).toHaveFocus();

    await screen.getByRole("button", { name: "Close project-0" }).click();
    await expect
      .element(screen.getByRole("button", { name: "Open project-1" }))
      .toHaveFocus();
    await screen.getByRole("button", { name: "Close project-1" }).click();
    await expect
      .element(screen.getByRole("button", { name: "Open project" }))
      .toHaveFocus();

    await collapse.click();
    await expect
      .element(screen.getByRole("button", { name: "Expand Projects sidebar" }))
      .toHaveFocus();
  });
});

async function renderProjects({
  count,
  selected: selectedIndex,
  paused = false,
}: {
  readonly count: number;
  readonly selected?: number;
  readonly paused?: boolean;
}) {
  const selected = vi.fn<(id: string, worktreePath?: string) => void>();
  const screen = await render(
    <Projects
      count={count}
      onSelect={selected}
      selectedRepositoryId={
        selectedIndex === undefined ? undefined : `project-${selectedIndex}`
      }
    />,
    {
      environment: {
        requests: fakeRequests(
          respond(RepositoryOperationsApi.paused, async () =>
            paused
              ? [
                  {
                    worktreePath: mainPath,
                    kind: "merge" as const,
                    conflicts: 1,
                  },
                ]
              : [],
          ),
        ),
      },
    },
  );
  return { screen, selected };
}

function Projects({
  count,
  onSelect,
  selectedRepositoryId,
}: {
  readonly count: number;
  readonly onSelect: (id: string, worktreePath?: string) => void;
  readonly selectedRepositoryId: string | undefined;
}) {
  const [collapsed, setCollapsed] = useState(true);
  const [projects, setProjects] = useState(() =>
    Array.from({ length: count }, (_, index) =>
      catalogEntry({ id: `project-${index}`, name: `project-${index}` }),
    ),
  );
  return (
    <div style={{ height: 400, width: collapsed ? 56 : 280 }}>
      <ProjectsSidebar
        closeRepository={({ id }) =>
          setProjects((open) => open.filter((project) => project.id !== id))
        }
        collapse={() => setCollapsed(true)}
        expand={() => setCollapsed(false)}
        navigation={{
          openRepositories: projects,
          selectedRepositoryId,
          sidebarCollapsed: collapsed,
          workspaceView: "repository",
        }}
        openProject={ignored}
        openRepositorySettings={ignored}
        openSettings={ignored}
        selectRepository={({ id }, worktreePath) => onSelect(id, worktreePath)}
      />
    </div>
  );
}

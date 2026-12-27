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
  it("scrolls to the last project of a long list", async () => {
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

  it("brings the open project into view", async () => {
    const { screen } = await renderProjects({ count: 30, selected: 20 });
    await expect
      .element(screen.getByRole("button", { name: "project-20" }))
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
    await screen
      .getByRole("button", { name: /1 file with conflicts$/ })
      .click();
    expect(selected).toHaveBeenLastCalledWith("project-0", mainPath);
  });

  it("closes a project from the menu of its tile and brings it back with Undo", async () => {
    const { screen } = await renderProjects({ count: 3 });
    const tile = screen.getByRole("button", { name: "project-1" });
    (tile.element() as HTMLElement).focus();

    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await screen.getByRole("menuitem", { name: "Close" }).click();
    await expect.element(tile).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "project-2" }))
      .toHaveFocus();

    await screen.getByRole("button", { name: "Undo" }).click();
    await expect.element(tile).toBeVisible();
  });

  it("opens a project by its place in the list with the keyboard", async () => {
    const { screen, selected } = await renderProjects({ count: 3 });
    await expect
      .element(screen.getByRole("button", { name: "project-2" }))
      .toBeVisible();
    const mod = navigator.platform.startsWith("Mac") ? "Meta" : "Control";

    await userEvent.keyboard(`{${mod}>}{Alt>}9{/Alt}{/${mod}}`);
    expect(selected).not.toHaveBeenCalled();
    await userEvent.keyboard(`{${mod}>}{Alt>}3{/Alt}{/${mod}}`);

    await expect
      .poll(() => selected)
      .toHaveBeenCalledWith("project-2", undefined);
  });

  it("moves a project by dragging it and from its menu", async () => {
    const { screen, moved } = await renderProjects({ count: 3 });
    const first = screen.getByRole("button", { name: "project-0" });

    await first.dropTo(screen.getByRole("button", { name: "project-2" }));
    expect(moved).toHaveBeenLastCalledWith("project-0", "project-2");

    await first.click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Move up" }))
      .toHaveAttribute("aria-disabled", "true");
    await screen.getByRole("menuitem", { name: "Move down" }).click();
    expect(moved).toHaveBeenLastCalledWith("project-0", "project-1");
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
  const moved = vi.fn<(id: string, targetId: string) => void>();
  const screen = await render(
    <Projects
      count={count}
      onMove={moved}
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
  return { screen, moved, selected };
}

function Projects({
  count,
  onMove,
  onSelect,
  selectedRepositoryId,
}: {
  readonly count: number;
  readonly onMove: (id: string, targetId: string) => void;
  readonly onSelect: (id: string, worktreePath?: string) => void;
  readonly selectedRepositoryId: string | undefined;
}) {
  const [projects, setProjects] = useState(() =>
    Array.from({ length: count }, (_, index) => ({
      ...catalogEntry({ id: `project-${index}`, name: `project-${index}` }),
      label: `project-${index}`,
    })),
  );
  return (
    <div style={{ height: 400, width: 56 }}>
      <ProjectsSidebar
        closeRepository={({ id }) => {
          setProjects((open) => open.filter((project) => project.id !== id));
          return () => setProjects(projects);
        }}
        navigation={{
          openRepositories: projects,
          selectedRepositoryId,
          repositorySettingsId: undefined,
          workspaceView: "repository",
        }}
        moveRepository={({ id }, target) => onMove(id, target.id)}
        openProject={ignored}
        openRepositorySettings={ignored}
        openSettings={ignored}
        selectRepository={({ id }, worktreePath) => onSelect(id, worktreePath)}
        updates={() => null}
      />
    </div>
  );
}

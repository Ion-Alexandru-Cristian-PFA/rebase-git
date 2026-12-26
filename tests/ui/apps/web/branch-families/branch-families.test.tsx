import { beforeEach, describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  fakeBranchFamilies,
  familyBranch,
} from "#tests-support/branch-families.ts";
import { BranchesSidebarFixture } from "#tests-support/branches-sidebar-fixture.tsx";
import { fakeRequests, idleOperation } from "#tests-support/fake-requests.ts";
import {
  mainPath,
  repositoryId,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { ExperimentalSettings } from "#web/features/experiments/experiments.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

describe("branch families", () => {
  beforeEach(() => localStorage.clear());

  it("offers the view only while the experiment is on", async () => {
    const { screen, experiment } = await renderFamilies({ on: false });
    const toggle = screen.getByRole("button", { name: "Families" });
    await expect
      .element(screen.getByRole("button", { name: "Tree view" }))
      .toBeVisible();
    await expect.element(toggle).not.toBeInTheDocument();

    await experiment.click();
    await toggle.click();
    await expect
      .element(screen.getByRole("treeitem", { name: "stack", exact: true }))
      .toHaveAttribute("aria-expanded", "true");

    await experiment.click();
    await expect.element(toggle).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("treeitem", { name: "stack", exact: true }))
      .not.toHaveAttribute("aria-expanded");
  });

  it("opens and closes a family from the keyboard and its own button", async () => {
    const { screen, branch } = await renderFamilies();
    await branch("stack").click();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(branch("stack-top")).not.toBeInTheDocument();
    await expect
      .element(branch("stack"))
      .toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await expect
      .element(screen.getByRole("tree", { name: "Branches" }))
      .toHaveAttribute(
        "aria-activedescendant",
        branch("stack-top").element().id,
      );
    await screen
      .getByRole("button", { name: "Hide branches of stack" })
      .click();
    await expect.element(branch("stack-top")).not.toBeInTheDocument();
  });

  it("moves a branch, but never the trunk, by dropping it on a branch, a group and the trunk", async () => {
    const { arranged, branch, screen } = await renderFamilies();
    const group = screen.getByRole("treeitem", { name: /^Look, group/ });

    await branch("main").click();
    await branch("alone").click({ modifiers: ["ControlOrMeta"] });
    await userEvent.dragAndDrop(branch("alone"), branch("stack-top"));
    await expect.element(branch("alone")).toHaveAttribute("aria-level", "4");
    await userEvent.dragAndDrop(branch("alone"), group);
    await expect.element(branch("alone")).toHaveAttribute("aria-level", "3");
    await userEvent.dragAndDrop(branch("alone"), branch("main"));
    await expect.element(branch("alone")).toHaveAttribute("aria-level", "2");
    await userEvent.dragAndDrop(branch("stack"), branch("stack-top"));

    expect(arranged.mock.calls.map(([place]) => place)).toEqual([
      { names: ["alone"], place: { _tag: "Parent", name: "stack-top" } },
      { names: ["alone"], place: { _tag: "Group", name: "Look" } },
      { names: ["alone"], place: { _tag: "Parent", name: "main" } },
    ]);
  });

  it("sets a parent from the menu and refuses one that would make a circle", async () => {
    const { arranged, branch, screen } = await renderFamilies();
    await branch("stack").click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Set parent…" }).click();
    const field = screen.getByRole("combobox", { name: "Parent of stack" });
    await field.fill("stack-top");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Pick a branch from the list.");
    await field.fill("alone");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(branch("stack-top"))
      .toHaveAttribute("aria-level", "4");
    expect(arranged).toHaveBeenCalledExactlyOnceWith({
      names: ["stack"],
      place: { _tag: "Parent", name: "alone" },
    });
  });

  it("shows a new branch under the closed one it was made from", async () => {
    const { branch, screen } = await renderFamilies();
    await branch("stack").click();
    await userEvent.keyboard("{ArrowLeft}");
    await expect
      .element(branch("stack"))
      .toHaveAttribute("aria-expanded", "false");
    await branch("stack").click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Create" }).click();
    await screen.getByRole("menuitem", { name: /^Branch/ }).click();
    await userEvent.keyboard("idea");
    await userEvent.keyboard("{Enter}");
    await expect.element(branch("idea")).toHaveAttribute("aria-level", "3");
    await expect
      .element(branch("idea"))
      .toHaveAttribute("aria-selected", "true");
  });

  it("makes a group from the selected branches, renames it and takes it apart", async () => {
    const { branch, screen } = await renderFamilies();
    await branch("alone").click();
    await branch("stack").click({ modifiers: ["ControlOrMeta"] });
    await branch("stack").click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Move to group" }).click();
    await screen.getByRole("menuitem", { name: "New group…" }).click();
    await screen.getByRole("textbox", { name: "Group name" }).fill("Speed");
    await userEvent.keyboard("{Enter}");
    const group = (name: string) =>
      screen.getByRole("treeitem", { name: `${name}, group of 2` });
    await expect.element(group("Speed")).toBeVisible();

    await group("Speed").hover();
    await screen.getByRole("button", { name: "Actions for Speed" }).click();
    await screen.getByRole("menuitem", { name: "Rename…" }).click();
    await screen.getByRole("textbox", { name: "Rename Speed" }).fill("Fast");
    await userEvent.keyboard("{Enter}");
    await expect.element(group("Fast")).toBeVisible();

    await group("Fast").click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Ungroup" }).click();
    await expect.element(group("Fast")).not.toBeInTheDocument();
    await expect.element(branch("alone")).toHaveAttribute("aria-level", "2");
  });
});

async function renderFamilies({ on = true } = {}) {
  const changes = testChanges();
  const { arranged, routes } = fakeBranchFamilies(
    [
      familyBranch("main", { committedAt: 1 }),
      familyBranch("stack", { committedAt: 5 }),
      familyBranch("stack-top", { committedAt: 4, parent: "stack" }),
      familyBranch("alone", { committedAt: 3 }),
      familyBranch("grouped", { committedAt: 2, group: "Look" }),
    ],
    () => changes.publish([repositoryId], "Refs"),
  );
  const screen = await render(
    <RepositoryScopeProvider
      scope={repositoryScope({ repositoryId, worktreePath: mainPath })}
    >
      <ExperimentalSettings />
      <div style={{ height: 480, width: 320 }}>
        <BranchesSidebarFixture />
      </div>
    </RepositoryScopeProvider>,
    {
      environment: {
        environmentId: crypto.randomUUID(),
        requests: fakeRequests(idleOperation, ...routes),
      },
      notifications: { currentRepositoryId: repositoryId },
      queryClient: changes.queryClient,
    },
  );
  const experiment = screen.getByRole("switch", { name: "Branch families" });
  if (on) {
    await experiment.click();
    await screen.getByRole("button", { name: "Families" }).click();
  }
  return {
    arranged,
    branch: (name: string) =>
      screen.getByRole("treeitem", {
        name: name === "main" ? /^main/ : name,
        exact: true,
      }),
    experiment,
    screen,
  };
}

import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  type ArrangeBranches,
  BranchFamiliesApi,
  type FamilyBranch,
} from "#contracts/branch-families/branch-families.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { RepositoryWorktreesApi } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import { BranchesSidebarFixture } from "#tests-support/branches-sidebar-fixture.tsx";
import {
  fakeRequests,
  idleOperation,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  mainPath,
  repositoryId,
  repositoryRefs,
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

  it("moves a branch by dropping it on a branch, a group and the trunk", async () => {
    const { arranged, branch, screen } = await renderFamilies();
    const group = screen.getByRole("treeitem", { name: /^Look, group/ });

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
  let branches: readonly FamilyBranch[] = [
    { name: "main", committedAt: 1 },
    { name: "stack", committedAt: 5 },
    { name: "stack-top", committedAt: 4, parent: "stack" },
    { name: "alone", committedAt: 3 },
    { name: "grouped", committedAt: 2, group: "Look" },
  ];
  const changes = testChanges();
  const arranged =
    vi.fn<(change: Pick<ArrangeBranches, "names" | "place">) => void>();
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
        requests: fakeRequests(
          idleOperation,
          respond(RepositoryRefsApi.read, async () =>
            repositoryRefs({
              branches: branches.map(({ name }) =>
                name === "main" ? { name, worktreePath: mainPath } : { name },
              ),
            }),
          ),
          respond(RepositoryWorktreesApi.status, async () => ({
            worktrees: [],
          })),
          respond(BranchFamiliesApi.read, async () => ({
            trunk: "main",
            branches,
          })),
          respond(BranchFamiliesApi.arrange, async ({ names, place }) => {
            arranged({ names, place });
            branches = branches.map(({ group, parent, ...branch }) => {
              const kept = {
                ...(group === undefined ? {} : { group }),
                ...(parent === undefined ? {} : { parent }),
              };
              if (!names.includes(branch.name)) return { ...branch, ...kept };
              if (place._tag === "Parent")
                return place.name === "main"
                  ? branch
                  : { ...branch, parent: place.name };
              return {
                ...branch,
                ...(parent === undefined ? {} : { parent }),
                ...(place.name === null ? {} : { group: place.name }),
              };
            });
            changes.publish([repositoryId], "Refs");
            return {};
          }),
        ),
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
